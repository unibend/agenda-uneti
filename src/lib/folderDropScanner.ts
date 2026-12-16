import {
  CanonicalTelegramExport,
  normalizeTelegramExport,
} from './telegramNormalizer';

export interface DiscoveredFile {
  file: File;
  relativePath: string;
}

export interface StagedValidChat {
  id: string;
  filename: string;
  relativePath: string;
  chat: CanonicalTelegramExport;
}

export interface FlaggedJsonFile {
  id: string;
  filename: string;
  relativePath: string;
  reason: string;
}

export interface FolderScanSummary {
  totalFilesScanned: number;
  totalJsonFound: number;
  ignoredNonJsonCount: number;
  validChats: StagedValidChat[];
  flaggedFiles: FlaggedJsonFile[];
}

interface FsEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
}

interface FsFileEntryLike extends FsEntryLike {
  isFile: true;
  file: (
    successCallback: (file: File) => void,
    errorCallback?: (err: unknown) => void
  ) => void;
}

interface FsDirectoryReaderLike {
  readEntries: (
    successCallback: (entries: FsEntryLike[]) => void,
    errorCallback?: (err: unknown) => void
  ) => void;
}

interface FsDirectoryEntryLike extends FsEntryLike {
  isDirectory: true;
  createReader: () => FsDirectoryReaderLike;
}

function readFileEntry(entry: FsFileEntryLike): Promise<DiscoveredFile> {
  return new Promise((resolve, reject) => {
    entry.file(
      (file) => {
        const cleanPath = (entry.fullPath || '').replace(/^\/+/, '') || file.name;
        resolve({ file, relativePath: cleanPath });
      },
      (err) => reject(err)
    );
  });
}

async function readAllDirectoryEntries(
  reader: FsDirectoryReaderLike
): Promise<FsEntryLike[]> {
  const allEntries: FsEntryLike[] = [];
  // Browsers like Chrome return entries in batches (often max 100 per call)
  while (true) {
    const batch = await new Promise<FsEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch || batch.length === 0) break;
    allEntries.push(...batch);
  }
  return allEntries;
}

async function traverseEntry(entry: FsEntryLike): Promise<DiscoveredFile[]> {
  if (entry.isFile) {
    try {
      const discovered = await readFileEntry(entry as FsFileEntryLike);
      return [discovered];
    } catch {
      return [];
    }
  }

  if (entry.isDirectory) {
    try {
      const reader = (entry as FsDirectoryEntryLike).createReader();
      const children = await readAllDirectoryEntries(reader);
      const nested = await Promise.all(children.map((child) => traverseEntry(child)));
      return nested.flat();
    } catch {
      return [];
    }
  }

  return [];
}

export async function collectDroppedFiles(
  dataTransfer: DataTransfer
): Promise<DiscoveredFile[]> {
  // Capture FileSystemEntry objects synchronously before any await because DataTransferItemList clears after event tick
  const items = Array.from(dataTransfer.items || []);
  const entries: FsEntryLike[] = [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => FsEntryLike | null;
    };
    const entry = withEntry.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }

  const fallbackFiles = Array.from(dataTransfer.files || []);
  let collected: DiscoveredFile[];

  if (entries.length > 0) {
    const traversed = await Promise.all(entries.map((entry) => traverseEntry(entry)));
    collected = traversed.flat();
  } else {
    collected = fallbackFiles.map((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
      return {
        file,
        relativePath: rel || file.name,
      };
    });
  }

  // Deduplicate by relative path + size
  const seen = new Set<string>();
  return collected.filter((item) => {
    const key = `${item.relativePath}:${item.file.size}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function collectInputFiles(fileList: FileList | null): DiscoveredFile[] {
  if (!fileList) return [];
  const files = Array.from(fileList);
  const seen = new Set<string>();
  const result: DiscoveredFile[] = [];

  for (const file of files) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const relativePath = rel || file.name;
    const key = `${relativePath}:${file.size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ file, relativePath });
  }

  return result;
}

function isJsonCandidate(file: File): boolean {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) return true;
  return file.type === 'application/json';
}

export async function scanAndNormalizeFiles(
  discovered: DiscoveredFile[]
): Promise<FolderScanSummary> {
  const jsonFiles = discovered.filter((d) => isJsonCandidate(d.file));
  const ignoredNonJsonCount = discovered.length - jsonFiles.length;

  const validChats: StagedValidChat[] = [];
  const flaggedFiles: FlaggedJsonFile[] = [];

  for (let idx = 0; idx < jsonFiles.length; idx++) {
    const item = jsonFiles[idx];
    const entryId = `scan-${Date.now()}-${idx}`;
    try {
      const rawText = await item.file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        flaggedFiles.push({
          id: entryId,
          filename: item.file.name,
          relativePath: item.relativePath,
          reason: 'Sintaxis JSON inválida o archivo corrupto.',
        });
        continue;
      }

      const norm = normalizeTelegramExport(parsed, {
        filename: item.file.name,
        relativePath: item.relativePath,
      });

      if (!norm.ok) {
        flaggedFiles.push({
          id: entryId,
          filename: item.file.name,
          relativePath: item.relativePath,
          reason: norm.reason,
        });
        continue;
      }

      validChats.push({
        id: entryId,
        filename: item.file.name,
        relativePath: item.relativePath,
        chat: norm.chat,
      });
    } catch {
      flaggedFiles.push({
        id: entryId,
        filename: item.file.name,
        relativePath: item.relativePath,
        reason: 'No se pudo leer el archivo desde el navegador.',
      });
    }
  }

  return {
    totalFilesScanned: discovered.length,
    totalJsonFound: jsonFiles.length,
    ignoredNonJsonCount,
    validChats,
    flaggedFiles,
  };
}
