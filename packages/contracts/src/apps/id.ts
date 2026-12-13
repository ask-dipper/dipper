import Type from "typebox";

export const AppId = Type.String({
  pattern: "^[a-z0-9]+(-[a-z0-9]+)*$",
  maxLength: 64,
  description: "The app's folder name under apps/, such as weekly-sales.",
});
