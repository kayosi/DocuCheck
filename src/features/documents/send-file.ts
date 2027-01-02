/**
 * Sends a file to a one-time Cloud Storage upload link, with progress and
 * cancellation. The link is signed for one file type and size, so the browser
 * must send exactly the headers the server chose.
 */
export function sendFile(options: {
  url: string;
  file: Blob;
  type: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
}): Promise<void> {
  const { url, file, type, headers, signal, onProgress } = options;
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Upload stopped"));
    // Phones often report no type for .docx files, so state it explicitly.
    const body = new Blob([file], { type });
    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.floor((event.loaded / event.total) * 100));
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(new Error(`Upload refused (${request.status})`));
    request.onerror = () => reject(new Error("Upload failed"));
    request.onabort = () => reject(new Error("Upload stopped"));
    request.onloadend = () => signal.removeEventListener("abort", stop);
    signal.addEventListener("abort", stop);
    request.send(body);
  });
}
