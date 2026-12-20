/**
 * Pure-web file access.
 *
 * Browsers that implement the File System Access API (Chrome / Edge and other
 * Chromium browsers in a secure context) get native-like open / save pickers
 * and can write directly back to the opened file. Other browsers transparently
 * fall back to <input type="file"> and a Blob download.
 */

export interface OpenedFile {
  name: string;
  content: string;
  handle: FileSystemFileHandle | null;
}

export interface SavedFile {
  name: string;
  handle: FileSystemFileHandle | null;
}

const PICKER_TYPES: FilePickerAcceptType[] = [
  {
    description: "Dolby DAX XML",
    accept: {
      "application/xml": [".xml", ".dax"],
      "text/xml": [".xml", ".dax"],
    },
  },
];

export function supportsFileSystemAccess(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.showOpenFilePicker === "function" &&
    typeof window.showSaveFilePicker === "function"
  );
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: string }).name === "AbortError"
  );
}

async function writeHandle(handle: FileSystemFileHandle, content: string): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

function pickBrowserFile(): Promise<OpenedFile | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".xml,.dax,application/xml,text/xml";
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    const finish = (value: OpenedFile | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(value);
    };

    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      file
        .text()
        .then((content) => finish({ name: file.name, content, handle: null }))
        .catch(() => finish(null));
    });
    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}

function downloadFile(content: string, fileName: string): SavedFile {
  const blob = new Blob([content], { type: "application/xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { name: fileName, handle: null };
}

export async function openXmlFile(): Promise<OpenedFile | null> {
  if (typeof window.showOpenFilePicker === "function") {
    try {
      const handles = await window.showOpenFilePicker({
        multiple: false,
        excludeAcceptAllOption: false,
        types: PICKER_TYPES,
        id: "dax-editor-open",
      });
      const handle = handles[0];
      if (!handle) return null;
      const file = await handle.getFile();
      return { name: file.name || handle.name, content: await file.text(), handle };
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
  }
  return pickBrowserFile();
}

export async function saveXmlFile(
  content: string,
  suggestedName: string,
  currentHandle: FileSystemFileHandle | null,
  saveAs = false,
): Promise<SavedFile | null> {
  const fileName = suggestedName || "dax-edited.xml";

  // Save directly back to the connected file handle when possible.
  if (currentHandle && !saveAs) {
    try {
      await writeHandle(currentHandle, content);
      return { name: currentHandle.name, handle: currentHandle };
    } catch (error) {
      if (isAbortError(error)) return null;
      // Permission may have expired or the file was moved: fall through to a
      // fresh save picker (or download fallback) instead of failing silently.
    }
  }

  if (typeof window.showSaveFilePicker === "function") {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        excludeAcceptAllOption: false,
        types: PICKER_TYPES,
        id: "dax-editor-save",
      });
      await writeHandle(handle, content);
      return { name: handle.name, handle };
    } catch (error) {
      if (isAbortError(error)) return null;
      throw error;
    }
  }

  return downloadFile(content, fileName);
}
