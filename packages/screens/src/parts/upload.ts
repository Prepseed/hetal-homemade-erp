/** Sending a file from the page straight to storage, with the presigned POST the server handed out. */
import type { OrderFile } from "@hetal/core";
import { ApiError, type ApiClient } from "@hetal/core/client";

/**
 * Keeps uploaded files with an order. The server keeps a file once however often it is asked, so a passing fault on the
 * line or at storage is tried again before anyone has to add the files a second time.
 */
export async function keepWithOrder(client: ApiClient, orderRef: string, uploads: string[]): Promise<OrderFile[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await client.post<OrderFile[]>(`/api/orders/${orderRef}/files`, { uploads });
    } catch (err) {
      const passing = !(err instanceof ApiError) || err.status >= 500;
      if (!passing || attempt === 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
}

/** XHR, not fetch, for how far it has got. The signed fields go first: storage ignores any that follow the file. */
export function sendToStorage(target: { url: string; fields: Record<string, string> }, file: File, onProgress: (percent: number) => void): Promise<void> {
  const form = new FormData();
  for (const [field, value] of Object.entries(target.fields)) form.append(field, value);
  form.append("file", file);
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", target.url);
    request.upload.onprogress = (event) => event.lengthComputable && onProgress(Math.round((event.loaded / event.total) * 100));
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`Storage refused the file (${/<Code>(.*?)<\/Code>/.exec(request.responseText)?.[1] ?? request.status})`)));
    request.onerror = () => reject(new Error("The file could not be sent. Check the internet connection."));
    request.send(form);
  });
}
