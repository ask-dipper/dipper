// Saves a file the page made, such as a CSV or an exported PNG, through the browser's download.
export function download(
  filename: string,
  type: string,
  data: Blob | Uint8Array<ArrayBuffer>,
): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function fromBase64(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
