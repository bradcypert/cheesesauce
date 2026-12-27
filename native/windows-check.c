// Run one approved check as an unprivileged, capability-free AppContainer.
// The parent supplies a clean environment and captures both output streams.
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#ifndef UNICODE
#define UNICODE
#endif
#include <windows.h>
#include <aclapi.h>
#include <userenv.h>
#include <stdio.h>
#include <wchar.h>

#define FAILED_SETUP 125
#define REQUIRE(op) do { if (!(op)) { fail = #op; error = GetLastError(); goto cleanup; } } while (0)
#define CHECK(op) do { error = (op); if (error) { fail = #op; goto cleanup; } } while (0)

typedef struct {
    HANDLE file;
    PACL original;
    PSECURITY_DESCRIPTOR descriptor;
    BOOL applied;
    SE_OBJECT_TYPE type;
} Grant;

static DWORD apply(Grant *item, PSID sid, SE_OBJECT_TYPE type, EXPLICIT_ACCESS_W rule) {
    item->type = type;
    DWORD err = GetSecurityInfo(item->file, type, DACL_SECURITY_INFORMATION,
        NULL, NULL, &item->original, NULL, &item->descriptor);
    if (err) return err;
    if (!item->original) return ERROR_INVALID_ACL;
    rule.Trustee.TrusteeForm = TRUSTEE_IS_SID;
    rule.Trustee.ptstrName = (LPWSTR)sid;
    PACL acl = NULL;
    err = SetEntriesInAclW(1, &rule, item->original, &acl);
    if (err) return err;
    err = SetSecurityInfo(item->file, item->type, DACL_SECURITY_INFORMATION,
        NULL, NULL, acl, NULL);
    LocalFree(acl);
    item->applied = !err;
    return err;
}

// Hold the original object open through cleanup. Never follow a link in place
// of the checkout, scratch directory or worktree metadata.
static DWORD grant(Grant *item, WCHAR *path, PSID sid, BOOL metadata) {
    // A metadata-only handle does not participate in Windows share checks.
    // Hold a data handle that excludes writers and delete/rename for the
    // entire job, independently of inherited ACLs on the task folder.
    DWORD rights = READ_CONTROL | WRITE_DAC | FILE_READ_ATTRIBUTES;
    if (metadata) rights |= FILE_READ_DATA;
    item->file = CreateFileW(path, rights,
        metadata ? FILE_SHARE_READ : FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (item->file == INVALID_HANDLE_VALUE) {
        DWORD err = GetLastError();
        return metadata && err == ERROR_FILE_NOT_FOUND ? 0 : err;
    }
    BY_HANDLE_FILE_INFORMATION info;
    if (!GetFileInformationByHandle(item->file, &info)) return GetLastError();
    if ((info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) ||
        (!!(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) == metadata) ||
        (metadata && info.nNumberOfLinks != 1)) return ERROR_INVALID_DATA;

    EXPLICIT_ACCESS_W rule = {0};
    rule.grfAccessMode = metadata ? DENY_ACCESS : GRANT_ACCESS;
    rule.grfAccessPermissions = FILE_WRITE_DATA | FILE_APPEND_DATA | FILE_WRITE_EA | FILE_WRITE_ATTRIBUTES | DELETE;
    if (!metadata) {
        rule.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
        rule.grfAccessPermissions |= FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;
    }
    return apply(item, sid, SE_FILE_OBJECT, rule);
}

#ifdef TEST_SERVER_NULL
// The ephemeral Windows Server runner denies AppContainers even the NUL
// device. Go and Cargo need it for child stdio. Scope the exception to the
// fresh test SID and revoke it when the process tree exits. Never shipped.
// NUL is shared by all parallel jobs. Serialize just the ACL edits and
// remove only this profile's entry from the current ACL on exit. Restoring
// a snapshot would drop newer grants or resurrect already revoked ones.
static DWORD updateNull(PSID sid, ACCESS_MODE mode) {
    HANDLE mutex = CreateMutexW(NULL, FALSE, L"Local\\CheesesauceTestNullAcl");
    if (!mutex) return GetLastError();
    DWORD wait = WaitForSingleObject(mutex, 30000);
    if (wait != WAIT_OBJECT_0 && wait != WAIT_ABANDONED) {
        DWORD err = wait == WAIT_TIMEOUT ? ERROR_TIMEOUT : GetLastError();
        CloseHandle(mutex);
        return err;
    }
    Grant item = {0};
    item.file = CreateFileW(L"\\\\.\\NUL", READ_CONTROL | WRITE_DAC,
        FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
    DWORD err;
    if (item.file == INVALID_HANDLE_VALUE) err = GetLastError();
    else {
        EXPLICIT_ACCESS_W rule = {0};
        rule.grfAccessMode = mode;
        if (mode == GRANT_ACCESS)
            rule.grfAccessPermissions = FILE_GENERIC_READ | FILE_GENERIC_WRITE;
        err = apply(&item, sid, SE_KERNEL_OBJECT, rule);
        if (item.descriptor) LocalFree(item.descriptor);
        CloseHandle(item.file);
    }
    ReleaseMutex(mutex);
    CloseHandle(mutex);
    return err;
}
#endif

static DWORD restore(Grant *item) {
    DWORD err = 0;
    if (item->applied) err = SetSecurityInfo(item->file, item->type,
        DACL_SECURITY_INFORMATION, NULL, NULL, item->original, NULL);
    if (item->descriptor) LocalFree(item->descriptor);
    if (item->file && item->file != INVALID_HANDLE_VALUE) CloseHandle(item->file);
    return err;
}

int wmain(int argc, wchar_t **argv) {
    if (argc != 7) return FAILED_SETUP;
    WCHAR *name = argv[1], *cwd = argv[2], *metadata = argv[3],
          *scratch = argv[4], *shell = argv[5], *command = argv[6];
    Grant work = {0}, temp = {0}, git = {0};
#ifdef TEST_SERVER_NULL
    BOOL nullGranted = FALSE;
#endif
    SECURITY_CAPABILITIES caps = {0}; // In particular, no internet or LAN.
    STARTUPINFOEXW si = {0};
    PROCESS_INFORMATION proc = {0};
    HANDLE job = NULL;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    SIZE_T size = 0;
    DWORD result = FAILED_SETUP, error = 0;
    const char *fail = NULL;
    BOOL initialized = FALSE;

    // A SID alone has no profile store on a clean Windows host.
    REQUIRE(GetFileAttributesW(shell) != INVALID_FILE_ATTRIBUTES);
    CHECK(CreateAppContainerProfile(name, name, L"Cheesesauce project check", NULL, 0, &caps.AppContainerSid));
#ifdef TEST_SERVER_NULL
    CHECK(updateNull(caps.AppContainerSid, GRANT_ACCESS));
    nullGranted = TRUE;
#endif
    CHECK(grant(&git, metadata, caps.AppContainerSid, TRUE));
    CHECK(grant(&work, cwd, caps.AppContainerSid, FALSE));
    CHECK(grant(&temp, scratch, caps.AppContainerSid, FALSE));
    REQUIRE((job = CreateJobObjectW(NULL, NULL)));
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    REQUIRE(SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits)));
    InitializeProcThreadAttributeList(NULL, 1, 0, &size);
    REQUIRE((si.lpAttributeList = HeapAlloc(GetProcessHeap(), 0, size)));
    REQUIRE(InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &size));
    initialized = TRUE;
    REQUIRE(UpdateProcThreadAttribute(si.lpAttributeList, 0,
        PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &caps, sizeof(caps), NULL, NULL));
    si.StartupInfo.cb = sizeof(si);
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    si.StartupInfo.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    si.StartupInfo.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    REQUIRE(CreateProcessW(shell, command, NULL, NULL, TRUE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW,
        NULL, cwd, &si.StartupInfo, &proc));
    REQUIRE(AssignProcessToJobObject(job, proc.hProcess));
    REQUIRE(ResumeThread(proc.hThread) != (DWORD)-1);
    REQUIRE(WaitForSingleObject(proc.hProcess, INFINITE) == WAIT_OBJECT_0);
    REQUIRE(GetExitCodeProcess(proc.hProcess, &result));

cleanup:
    if (fail && proc.hProcess) TerminateProcess(proc.hProcess, FAILED_SETUP);
    if (job) CloseHandle(job); // End any descendants before revoking grants.
    if (proc.hThread) CloseHandle(proc.hThread);
    if (proc.hProcess) CloseHandle(proc.hProcess);
    if (initialized) DeleteProcThreadAttributeList(si.lpAttributeList);
    if (si.lpAttributeList) HeapFree(GetProcessHeap(), 0, si.lpAttributeList);
#ifdef TEST_SERVER_NULL
    DWORD nullError = nullGranted ? updateNull(caps.AppContainerSid, REVOKE_ACCESS) : 0;
    if (nullError) {
        fprintf(stderr, "AppContainer: NUL cleanup failed (%lu)\n", nullError);
        result = FAILED_SETUP;
    }
#endif
    if (caps.AppContainerSid) {
        FreeSid(caps.AppContainerSid);
        HRESULT removed = DeleteAppContainerProfile(name);
        if (FAILED(removed)) fprintf(stderr, "AppContainer: profile cleanup failed (0x%lx)\n", (unsigned long)removed);
    }
    DWORD a = restore(&temp), b = restore(&work), c = restore(&git);
    if (fail) fprintf(stderr, "AppContainer: %s failed (%lu)\n", fail, error);
    if (a || b || c) fprintf(stderr, "AppContainer: ACL cleanup failed (%lu, %lu, %lu)\n", a,b,c);
    return fail || a || b || c ? FAILED_SETUP : (int)result;
}
