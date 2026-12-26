const page = "pageInfo { hasNextPage endCursor }";
const team = "id name key visibility organization { urlKey }";
const fields = `
  id identifier title description updatedAt url team { id }
  creator { displayName } assignee { displayName } state { type name }
  labels(first: 100) { nodes { name } pageInfo { hasNextPage } }
  comments(first: 1) { nodes { id } pageInfo { hasNextPage } }`;
const result = "success issue { id identifier url }";
export const operations = {
  assigned: `query Assigned($after: String) {
    issues(first: 50, after: $after, orderBy: updatedAt, filter: {assignee: {isMe: {eq: true}}, state: {type: {nin: ["completed","canceled","duplicate"]}}}) {
      nodes { id identifier title url updatedAt assignee {id} team { ${team} } } ${page}
    }
  }`,
  reviews: `query ReviewRequests($after: String) {
    viewer { id organization { id urlKey } }
    notifications(first: 50, after: $after, filter: {type: {in: ["pullRequestReviewRequested","pullRequestReviewRerequested"]}}) {
      nodes { __typename ... on PullRequestNotification { id type pullRequestId createdAt user {id} actor {displayName} snoozedUntilAt } } ${page}
    }
  }`,
  viewer: `query Viewer { viewer { id displayName organization { id name } } }`,
  teams: `query Teams($after: String, $filter: TeamFilter) {
    teams(first: 50, after: $after, filter: $filter) { nodes { ${team} } ${page} }
  }`,
  search: `query Search($id: String!, $filter: IssueFilter!, $after: String) {
    team(id: $id) { issues(first: 25, orderBy: updatedAt, after: $after, filter: $filter) {
      nodes { ${fields} } ${page}
    } }
  }`,
  issue: `query Detail($id: String!) { issue(id: $id) { ${fields} } }`,
  comments: `query Discussion($id: String!, $after: String) {
    issue(id: $id) { team { id } comments(first: 30, after: $after) {
      nodes { body createdAt user { displayName } } ${page}
    } }
  }`,
  labels: `query Labels($id: ID!, $after: String) {
    rows: issueLabels(first: 100, after: $after, filter: {or: [{team: {id: {eq: $id}}}, {team: {null: true}}]}) {
      nodes { id name isGroup } ${page}
    }
  }`,
  members: `query Members($id: String!, $after: String) {
    team(id: $id) { rows: members(first: 100, after: $after) { nodes { id name: displayName } ${page} } }
  }`,
  relations: `query Relationships($id: String!) {
    issue(id: $id) { id team { id } parent { id }
      relations(first: 100) { nodes { type relatedIssue { id } } pageInfo { hasNextPage } }
      inverseRelations(first: 100) { nodes { type issue { id } } pageInfo { hasNextPage } }
    }
  }`,
  block: `mutation Block($input: IssueRelationCreateInput!) {
    result: issueRelationCreate(input: $input) { success }
  }`,
  states: `query States($id: String!) {
    team(id: $id) { defaultIssueState { id type } states(first: 250) { nodes { id name type position } } }
  }`,
  create: `mutation Create($input: IssueCreateInput!) { result: issueCreate(input: $input) { ${result} } }`,
  update: `mutation Update($id: String!, $input: IssueUpdateInput!) { result: issueUpdate(id: $id, input: $input) { ${result} } }`,
  comment: `mutation Comment($input: CommentCreateInput!) { result: commentCreate(input: $input) { success comment { url } } }`,
};
