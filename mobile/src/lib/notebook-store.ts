import { Platform } from "react-native";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { Directory, File, Paths } from "expo-file-system";
import { recordActivityEvent } from "./activity-events";
import type { Book } from "./study-notebook";
import { getDeviceCacheRevision, isDeviceCacheOwner } from "./device-cache";

// One encrypted file per notebook. No extracted text, prompt, filename or recording in AsyncStorage.
const enc = new TextEncoder();
const web = new Map<string, Book[]>();
let queue = Promise.resolve<void>(undefined);
function serial<T>(fn: () => Promise<T>) {
  const work = queue.then(fn, fn);
  queue = work.then(
    () => undefined,
    () => undefined,
  );
  return work;
}
export function notebookStore(userId: string, campus: string | null) {
  const scope = JSON.stringify(["kira-v1", userId, campus]),
    revision = getDeviceCacheRevision();
  function check() {
    if (!isDeviceCacheOwner(userId) || revision !== getDeviceCacheRevision())
      throw new Error("Sign in again to open these notebooks.");
  }
  const verifiedFiles=new Map<string,string>();
  // Keep note IDs in memory only. Analytics sees creation counts, never
  // the ID, title, text or course. Existing notes and edits do not count.
  const known = new Map<string, Set<string>>();
  const noteIds = (book: Book) => new Set(book.sources.filter(s => s.kind === "note" && !s.coursePlan).map(s => s.id));
  function countSaved(book: Book, isNew: boolean, before = known.get(book.id)) {
    const after = noteIds(book);
    known.set(book.id, after);
    try {
      if (isNew) recordActivityEvent("feature_completed", { screen: "notebooks", feature: "notebook_created" });
      if (isNew || before) {
        for (const id of after) if (!before?.has(id))
          recordActivityEvent("feature_completed", { screen: "notebooks", feature: "note_created" });
      }
    } catch { /* An analytics failure must never invalidate a successful save. */ }
  }
  let unreadable=0;
  async function storage() {
    check();
    const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, scope);
    const path = new Directory(Paths.document, "kira-books", hash);
    if (!path.exists) path.create({ intermediates: true, idempotent: true });
    const alias = "kira." + hash;
    const stored = await SecureStore.getItemAsync(alias);
    if (!stored && path.list().some((f) => f.name.endsWith(".book")))
      throw new Error("Your device could not unlock these notebooks. Try again after unlocking your phone.");
    const key = stored
      ? await Crypto.AESEncryptionKey.import(stored, "base64")
      : await Crypto.AESEncryptionKey.generate();
    if (!stored)
      await SecureStore.setItemAsync(alias, await key.encoded("base64"), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    check();
    return { path, key };
  }
  const aad = (id: string) => ({ additionalData: enc.encode(scope + id) });
  // Rendered audio lives beside the encrypted notebook, outside the book
  // JSON, so library listings don't load megabytes of audio into JS.
  function recordingKey(bookId: string, chapter: string) {
    if (![bookId, chapter].every(id => /^[0-9a-f-]{36}$/i.test(id))) throw Error("Invalid lesson.");
    return bookId + "." + chapter + ".lesson";
  }
  return {
    recording: (bookId: string, chapter: string, payload?: string) =>
      serial(async () => {
        check();
        if (Platform.OS === "web") return undefined;
        const name = recordingKey(bookId, chapter);
        const { path, key } = await storage();
        if (!path.list().some(file => file.name.startsWith(bookId + ".") && file.name.endsWith(".book"))) {
          throw Error("This notebook was removed.");
        }
        const file = new File(path, name);
        if (payload !== undefined) {
          const sealed = await Crypto.aesEncryptAsync(enc.encode(payload), key, aad(name));
          const bytes = await sealed.combined("bytes");
          check();
          file.create({overwrite:true});
          try { file.write(bytes); } catch(error) { if(file.exists) file.delete(); throw error; }
          return;
        }
        if (!file.exists) return;
        const decoded = await Crypto.aesDecryptAsync(Crypto.AESSealedData.fromCombined(await file.bytes()), key, aad(name));
        check();
        return new TextDecoder().decode(decoded);
      }),
    failures:()=>unreadable,
    list: () =>
      serial(async () => {
        check();
        if (Platform.OS === "web") return web.get(scope) ?? [];
        const { path, key } = await storage();
        const books: Book[] = [];
        const failed=new Set<string>();
        unreadable=0;
        const files = path
          .list()
          .filter((f) => f instanceof File && f.name.endsWith(".book"))
          .sort((a, b) => b.name.localeCompare(a.name));
        for (const file of files) {
          if (!(file instanceof File)) continue;
          const id = file.name.split(".")[0]!;
          if (books.some((b) => b.id === id)) continue;
          try {
          const raw = await Crypto.aesDecryptAsync(
            Crypto.AESSealedData.fromCombined(await file.bytes()),
            key,
            aad(id),
          );
          const book: Book = JSON.parse(new TextDecoder().decode(raw));
          if (book.id !== id) throw new Error("Unable to restore notebook.");
          if(!Array.isArray(book.sources)||!Array.isArray(book.outputs)||!Array.isArray(book.chat))throw Error("Invalid notebook.");
          verifiedFiles.set(id,file.name);
          known.set(id, noteIds(book));
          books.push(book);
          } catch {
            // Isolate interrupted writes. Try the previous encrypted version of this book.
            check();
            failed.add(id);
          }
        }
        check();
        unreadable=failed.size;
        if (unreadable && !books.length) throw Error("Could not read your saved notebooks. Unlock your phone and retry. Your files have been kept.");
        return books.sort((a, b) => b.updated - a.updated);
      }),
    save: (book: Book, maximum=Infinity) =>
      serial(async () => {
        check();
        // Check inside the serialized write, including simultaneous editors
        // and downgrades. Existing notebooks always remain editable.
        const checkLimit=(ids:string[])=>{
          const unique=new Set(ids);
          if(!unique.has(book.id) && unique.size>=maximum)
            throw Error("Your plan includes "+maximum+" notebooks. Remove a notebook or upgrade to create another.");
        };
        if (Platform.OS === "web") {
          checkLimit((web.get(scope)??[]).map(b=>b.id));
          const old = web.get(scope)?.find(b => b.id === book.id);
          web.set(scope, [book, ...(web.get(scope) ?? []).filter((b) => b.id !== book.id)]);
          countSaved(book, !old, old && noteIds(old));
          return;
        }
        const { path, key } = await storage();
        if(Number.isFinite(maximum))
          checkLimit(path.list().filter(f=>f.name.endsWith(".book")).map(f=>f.name.split(".")[0]!));
        const raw = JSON.stringify(book);
        const bytes = await (
          await Crypto.aesEncryptAsync(enc.encode(raw), key, aad(book.id))
        ).combined("bytes");
        const old = path.list().filter((f) => f.name.startsWith(book.id + ".") && f.name.endsWith(".book"));
        const version = Math.max(Date.now(), ...old.map((f) => Number(f.name.split(".")[1]) + 1));
        const temp = new File(path, book.id + ".pending");
        check();
        temp.create({ overwrite: true });
        temp.write(bytes);
        const proof = await Crypto.aesDecryptAsync(
          Crypto.AESSealedData.fromCombined(await temp.bytes()),
          key,
          aad(book.id),
        );
        if (new TextDecoder().decode(proof) !== raw)
          throw new Error("Could not verify your saved notebook. Free some space and retry.");
        check();
        temp.move(new File(path, book.id + "." + version + ".book"));
        countSaved(book, old.length === 0);
        const previous=verifiedFiles.get(book.id);
        verifiedFiles.set(book.id,temp.name);
        for (const f of old) if (previous && f instanceof File && f.name!==previous) f.delete();
        const chapters = new Set(book.outputs.flatMap(o => o.chapterKeys ?? []));
        for (const f of path.list()) {
          if (f instanceof File && f.name.startsWith(book.id+".") && f.name.endsWith(".lesson") &&
              !chapters.has(f.name.split(".")[1]!)) f.delete();
        }
      }),
    remove: (id: string) =>
      serial(async () => {
        check();
        if (Platform.OS === "web") {
          web.set(
            scope,
            (web.get(scope) ?? []).filter((b) => b.id !== id),
          );
          return;
        }
        const { path } = await storage();
        for (const f of path.list()) if (f instanceof File && f.name.startsWith(id + ".")) f.delete();
      }),
  };
}
