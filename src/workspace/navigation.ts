import { useState, useRef } from "react";
import type { Project } from "../projects/model";
import type { View } from "./model";
import type { Section } from "./projects";

// History stays in memory. Only the destination itself enters the journal.
type Destination = View & { parent?: Destination };
export function useNavigation() {
  const [place, set] = useState<View>({ kind: "session" });
  const returnTo = useRef<Destination | undefined>(undefined);
  const previousActivity = useRef<
    | {
        place: View;
        task: string;
        report: boolean;
        returnTo?: Destination;
      }
    | undefined
  >(undefined);
  const board = (section?: Section, project?: Project): View =>
    section
      ? { kind: "workspace", section, project: project?.id }
      : { kind: "home" };
  const list = place.kind === "home" || place.kind === "workspace";
  const current: Section | "Home" = place.pull
    ? "Pull requests"
    : place.kind === "issues"
      ? "Issues"
      : list
        ? (place.section ?? "Home")
        : "Conversations";
  return {
    place,
    origin: (): Destination => ({ ...place, parent: returnTo.current }),
    fromBoard:
      returnTo.current?.kind === "home" ||
      returnTo.current?.kind === "workspace",
    previousActivity,
    returnTo,
    set,
    board,
    current,
    home: list,
    issues: place.kind === "issues",
    pull: place.pull,
  };
}
