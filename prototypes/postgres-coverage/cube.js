module.exports = {
  contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
};
