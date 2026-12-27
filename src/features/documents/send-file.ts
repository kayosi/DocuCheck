/**
 * Sends a file to a one-time Supabase Storage upload URL, in the same shape as
 * the storage library's uploadToSignedUrl, but with progress and cancellation.
 */
export function sendFile(options: {
  url: string;
  file: Blob;
  type: string;
  apiKey: string;
  /** Cloud Storage: send the raw file with these headers instead of the Supabase form. */
  headers?: Record<string, string>;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
}): Promise<void> {
  const { url, file, type, apiKey, headers, signal, onProgress } = options;
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Upload stopped"));
    // Phones often report no type for .docx files, so state it explicitly.
    const body = headers ? new Blob([file], { type }) : new FormData();
    if (body instanceof FormData) {
      body.append("cacheControl", "3600");
      body.append("", new Blob([file], { type }));
    }

    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    request.open("PUT", url);
    if (headers) {
      for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    } else {
      request.setRequestHeader("apikey", apiKey);
      request.setRequestHeader("x-upsert", "false");
    }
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
