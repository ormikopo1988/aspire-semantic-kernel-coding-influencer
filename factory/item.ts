// Reads a ticket or a PR from GitHub, with everyone who had a hand in its text, for the checks in decide.ts.
// Field names and behaviour: https://docs.github.com/en/graphql/reference/issues and .../pulls
import type { Id, Item } from "./decide.ts";

/** Ten pages of 100. A history longer than that is refused rather than read. */
const mostPages = 10;

const page = "pageInfo { hasNextPage endCursor }";
const written = (editsAfter: string) => `author { ...who } body lastEditedAt
  userContentEdits(first: 100${editsAfter}) { ${page} nodes { editor { ...who } } }`;
const conversation = `title
  timelineItems(first: 100, after: $eventsAfter, itemTypes: [LABELED_EVENT, RENAMED_TITLE_EVENT]) { ${page} nodes {
    __typename
    ... on LabeledEvent { label { name } actor { ...who } }
    ... on RenamedTitleEvent { actor { ...who } }
  } }
  comments(first: 100, after: $commentsAfter) { ${page} nodes { ${written("")} } }`;
// One query for the text and its history: read apart, an edit could slip in between them.
// GitHub allows 100 labels on an item, so they fit on one page.
const query = `
fragment who on Actor { ... on User { databaseId } ... on Bot { databaseId } }
query ($owner: String!, $name: String!, $number: Int!, $editsAfter: String, $eventsAfter: String, $commentsAfter: String) {
  repository(owner: $owner, name: $name) { id issueOrPullRequest(number: $number) {
    __typename
    ... on Comment { ${written(", after: $editsAfter")} }
    ... on Labelable { labels(first: 100) { nodes { name } } }
    ... on Issue { ${conversation} }
    ... on PullRequest { headRepository { id } ${conversation} }
  } }
}`;

/** Holds no databaseId for an organization and other accounts that are neither a user nor a bot. */
type Account = { databaseId?: number } | null;
type Page<T> = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: (T | null)[] | null } | null;
type Written = {
  author: Account;
  body: string;
  lastEditedAt: string | null;
  userContentEdits: Page<{ editor: Account }>;
};
type TimelineEvent =
  | { __typename: "LabeledEvent"; label: { name: string }; actor: Account }
  | { __typename: "RenamedTitleEvent"; actor: Account };
type Answer = {
  id: string;
  issueOrPullRequest: Written & {
    __typename: "Issue" | "PullRequest";
    title: string;
    labels: { nodes: { name: string }[] };
    /** Only on a PR, and null when the fork is gone. */
    headRepository?: { id: string } | null;
    timelineItems: Page<TimelineEvent>;
    comments: Page<Written>;
  };
};

const idOf = (account: Account): Id => account?.databaseId ?? null;

/** The pages of one list, put together. */
class List<T> {
  readonly nodes: T[] = [];
  after: string | null = null;
  hasMore = true;
  /** GitHub may answer null for a list, or for an entry that it could not give. */
  hasGaps = false;

  add(next: Page<T>): void {
    const nodes = next?.nodes ?? [null];
    for (const node of nodes) {
      if (node === null) this.hasGaps = true;
      else this.nodes.push(node);
    }
    this.hasMore = next?.pageInfo.hasNextPage ?? false;
    this.after = next?.pageInfo.endCursor ?? this.after; // An empty page has no cursor.
  }

  get isWhole(): boolean {
    return !this.hasMore && !this.hasGaps;
  }
}

function history(text: Written, edits: List<{ editor: Account }>) {
  return {
    author: idOf(text.author),
    editors: edits.nodes.map((edit) => idOf(edit.editor)),
    // An edited text without one edit is a contradiction, so something is missing.
    historyIsWhole: edits.isWhole && (text.lastEditedAt === null || edits.nodes.length > 0),
    body: text.body,
  };
}

export async function readItem(graphqlUrl: string, token: string, repository: string, number: number): Promise<Item> {
  const [owner, name] = repository.split("/");

  const edits = new List<{ editor: Account }>();
  const events = new List<TimelineEvent>();
  const comments = new List<Written>();

  /** Reads the next page of all three lists at once. A list that has ended gives an empty page. */
  async function nextPage(): Promise<Answer> {
    const after = { editsAfter: edits.after, eventsAfter: events.after, commentsAfter: comments.after };
    const response = await fetch(graphqlUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "factory" },
      body: JSON.stringify({ query, variables: { owner, name, number, ...after } }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Reading #${number} answered ${response.status}: ${text}`);
    const { data, errors } = JSON.parse(text);
    // GraphQL answers 200 for a failed query too, sometimes with half of the data.
    if (errors || !data?.repository?.issueOrPullRequest) throw new Error(`Reading #${number} failed: ${text}`);
    const answer: Answer = data.repository;
    edits.add(answer.issueOrPullRequest.userContentEdits);
    events.add(answer.issueOrPullRequest.timelineItems);
    comments.add(answer.issueOrPullRequest.comments);
    return answer;
  }

  // The title and the body come from the first page, so an edit made while this reads on is in neither.
  const first = await nextPage();
  for (let pages = 1; pages < mostPages && [edits, events, comments].some((list) => list.hasMore); pages++)
    await nextPage();

  const item = first.issueOrPullRequest;
  const { editors, historyIsWhole, ...text } = history(item, edits);
  const renames = events.nodes.filter((event) => event.__typename === "RenamedTitleEvent");
  const labelled = events.nodes.filter((event) => event.__typename === "LabeledEvent");
  return {
    ...text,
    title: item.title,
    editors: [...editors, ...renames.map((event) => idOf(event.actor))],
    historyIsWhole: historyIsWhole && events.isWhole && comments.isWhole,
    fromAnotherRepository: item.__typename === "PullRequest" && item.headRepository?.id !== first.id,
    labels: item.labels.nodes.map((label) => label.name),
    labelled: labelled.map((event) => ({ label: event.label.name, by: idOf(event.actor) })),
    comments: comments.nodes.map((comment) => {
      const commentEdits = new List<{ editor: Account }>();
      commentEdits.add(comment.userContentEdits);
      return history(comment, commentEdits);
    }),
  };
}
