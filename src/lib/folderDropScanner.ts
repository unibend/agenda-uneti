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

export interface DropCollectionResult {
  files: DiscoveredFile[];
  readErrors: FlaggedJsonFile[];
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

const LOCAL_FILE_IO_TIMEOUT_MS = 12000;

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function describeFileAccessError(err: unknown, pathHint?: string): string {
  const name =
    err instanceof DOMException || err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const isDotPath = Boolean(pathHint && /(^|\/)\.[^/]/.test(pathHint));

  if (
    name === 'NotReadableError' ||
    name === 'SecurityError' ||
    name === 'NotAllowedError'
  ) {
    return isDotPath
      ? 'Acceso denegado por el sistema o navegador (posible carpeta oculta con punto "." o restricción de permisos en Linux).'
      : 'El navegador o sistema operativo bloqueó la lectura del archivo (verifica permisos de lectura).';
  }
  if (name === 'NotFoundError') {
    return 'El archivo o carpeta no pudo ser leído (ruta inaccesible o movida).';
  }
  if (msg) {
    return msg;
  }
  return isDotPath
    ? 'No se pudo leer desde una carpeta oculta (.) por restricciones del navegador o sistema.'
    : 'No se pudo leer el archivo desde el disco.';
}

function readFileEntry(entry: FsFileEntryLike): Promise<DiscoveredFile> {
  const entryPath = (entry.fullPath || '').replace(/^\/+/, '') || entry.name;
  return withTimeout(
    new Promise<DiscoveredFile>((resolve, reject) => {
      entry.file(
        (file) => {
          resolve({ file, relativePath: entryPath || file.name });
        },
        (err) => reject(err)
      );
    }),
    LOCAL_FILE_IO_TIMEOUT_MS,
    `Tiempo de espera agotado al leer "${entryPath}". Verifica que el navegador tenga permiso para acceder a esta ruta.`
  );
}

async function readAllDirectoryEntries(
  reader: FsDirectoryReaderLike,
  dirPath: string
): Promise<FsEntryLike[]> {
  const allEntries: FsEntryLike[] = [];
  // Browsers like Chrome return entries in batches (often max 100 per call)
  while (true) {
    const batch = await withTimeout(
      new Promise<FsEntryLike[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      }),
      LOCAL_FILE_IO_TIMEOUT_MS,
      `Tiempo de espera agotado al abrir la carpeta "${dirPath}".`
    );
    if (!batch || batch.length === 0) break;
    allEntries.push(...batch);
  }
  return allEntries;
}

async function traverseEntry(
  entry: FsEntryLike,
  readErrors: FlaggedJsonFile[],
  depth = 0
): Promise<DiscoveredFile[]> {
  const cleanPath = (entry.fullPath || '').replace(/^\/+/, '') || entry.name;

  if (entry.isFile) {
    try {
      const discovered = await readFileEntry(entry as FsFileEntryLike);
      return [discovered];
    } catch (err) {
      readErrors.push({
        id: `read-err-${Date.now()}-${readErrors.length}`,
        filename: entry.name,
        relativePath: cleanPath,
        reason: describeFileAccessError(err, cleanPath),
      });
      return [];
    }
  }

  if (entry.isDirectory) {
    if (depth > 25) {
      readErrors.push({
        id: `read-err-${Date.now()}-${readErrors.length}`,
        filename: entry.name,
        relativePath: cleanPath,
        reason: 'Profundidad de subcarpetas excesiva.',
      });
      return [];
    }

    try {
      const reader = (entry as FsDirectoryEntryLike).createReader();
      const children = await readAllDirectoryEntries(reader, cleanPath);
      const nested = await Promise.all(
        children.map((child) => traverseEntry(child, readErrors, depth + 1))
      );
      return nested.flat();
    } catch (err) {
      readErrors.push({
        id: `read-err-${Date.now()}-${readErrors.length}`,
        filename: entry.name,
        relativePath: cleanPath,
        reason: describeFileAccessError(err, cleanPath),
      });
      return [];
    }
  }

  return [];
}

export async function collectDroppedFiles(
  dataTransfer: DataTransfer
): Promise<DropCollectionResult> {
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
  const readErrors: FlaggedJsonFile[] = [];
  let collected: DiscoveredFile[];

  if (entries.length > 0) {
    const traversed = await Promise.all(
      entries.map((entry) => traverseEntry(entry, readErrors))
    );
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
  const uniqueFiles = collected.filter((item) => {
    const key = `${item.relativePath}:${item.file.size}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { files: uniqueFiles, readErrors };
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

function readFileTextSafe(file: File, relativePath: string): Promise<string> {
  return withTimeout(
    file.text(),
    LOCAL_FILE_IO_TIMEOUT_MS,
    `Tiempo de espera agotado al leer "${relativePath}". Si está en una carpeta oculta (.) en Linux, cópialo a una carpeta normal e inténtalo de nuevo.`
  );
}

export async function scanAndNormalizeFiles(
  discovered: DiscoveredFile[],
  initialReadErrors: FlaggedJsonFile[] = []
): Promise<FolderScanSummary> {
  const jsonFiles = discovered.filter((d) => isJsonCandidate(d.file));
  const ignoredNonJsonCount = discovered.length - jsonFiles.length;

  const validChats: StagedValidChat[] = [];
  const flaggedFiles: FlaggedJsonFile[] = [...initialReadErrors];

  for (let idx = 0; idx < jsonFiles.length; idx++) {
    const item = jsonFiles[idx];
    const entryId = `scan-${Date.now()}-${idx}`;
    try {
      const rawText = await readFileTextSafe(item.file, item.relativePath);
      if (!rawText.trim()) {
        flaggedFiles.push({
          id: entryId,
          filename: item.file.name,
          relativePath: item.relativePath,
          reason: 'El archivo está vacío o el sistema bloqueó su contenido.',
        });
        continue;
      }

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
    } catch (err) {
      flaggedFiles.push({
        id: entryId,
        filename: item.file.name,
        relativePath: item.relativePath,
        reason: describeFileAccessError(err, item.relativePath),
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
