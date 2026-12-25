export type SearchSnippet = { before: string; text: string; after: string };

export type ContentSearchHit = {
  id: string;
  title: string;
  href: string;
  preview: string;
  platformLabel: string;
  match?: SearchSnippet;
};
