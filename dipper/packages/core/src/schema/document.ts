// The title and labels an automatic skill carries in its front matter.
import Type from "typebox";

const Title = Type.String({
  minLength: 1,
  maxLength: 240,
  pattern: "^(?!.*[\\n\\r\\u2028\\u2029\\u0000])\\S(?:.*\\S)?$",
  description: "A short, single-line title in plain words, without a Markdown heading marker.",
});

const labels = { uniqueItems: true, maxItems: 50 };

export const DocumentFields = {
  title: Title,
  topics: Type.Optional(
    Type.Array(Title, {
      ...labels,
      description: "Subjects in plain words for grouping related skills. These don't grant access.",
    }),
  ),
  aliases: Type.Optional(
    Type.Array(Title, { ...labels, description: "Other names someone might search for." }),
  ),
};
