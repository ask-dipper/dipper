// The names of the cube and the relation Dipper itself reads: the calendar cube it writes into every
// model, and the relation Dipper Connectors publishes coverage as. The files that write those cubes
// (cubes/calendar-file.ts, cubes/coverage-file.ts) and the queries that read them share these.

/** The calendar cube's name, which each dated cube's join names. */
export const CALENDAR = "calendar";

/** The schema and relation Dipper Connectors publishes coverage as. */
export const COVERAGE_RELATION = "pipelines.coverage";
