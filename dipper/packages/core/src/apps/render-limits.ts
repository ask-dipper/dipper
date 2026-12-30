// How long a page may take to become a picture or a file. Browser code reads this too, so that
// the web page waits for a file as long as the server may take to make it.

/** How long the web server may take to send the page, before any dataset loads. */
export const OPEN_TIMEOUT_MS = 30_000;
/** How long a page may take to load its datasets and draw. Cube itself gives up at 2 minutes. */
export const DRAW_TIMEOUT_MS = 150_000;
/** How long the page and its frames may take to paint, once all of them are on the screen. */
export const PAINT_TIMEOUT_MS = 10_000;
/** How long the file itself may take. Custom code that never lets go would hold it forever. */
export const CAPTURE_TIMEOUT_MS = 60_000;

/**
 * How many rows the tables in a PDF or PNG show, all of them together. A file can't scroll, so its
 * tables grow to show their rows, and this keeps it from growing past what Chromium can draw.
 */
export const FILE_ROWS = 200;

/** The longest a job may hold its browser: a page draws and paints again once it is full height. */
const JOB_MS = OPEN_TIMEOUT_MS + 2 * (DRAW_TIMEOUT_MS + PAINT_TIMEOUT_MS) + CAPTURE_TIMEOUT_MS;

/** How long a job may wait for a browser: longer than the longest one ahead of it may take. */
export const BROWSER_WAIT_MS = JOB_MS + 60_000;

/** The longest a job may take in all, in line and then in its browser. */
export const RENDER_LIMIT_MS = BROWSER_WAIT_MS + JOB_MS;
