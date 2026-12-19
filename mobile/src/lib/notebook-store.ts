import { Platform } from "react-native";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { Directory, File, Paths } from "expo-file-system";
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
  return {
    list: () =>
      serial(async () => {
        check();
        if (Platform.OS === "web") return web.get(scope) ?? [];
        const { path, key } = await storage();
        const books: Book[] = [];
        const files = path
          .list()
          .filter((f) => f instanceof File && f.name.endsWith(".book"))
          .sort((a, b) => b.name.localeCompare(a.name));
        for (const file of files) {
          if (!(file instanceof File)) continue;
          const id = file.name.split(".")[0]!;
          if (books.some((b) => b.id === id)) continue;
          const raw = await Crypto.aesDecryptAsync(
            Crypto.AESSealedData.fromCombined(await file.bytes()),
            key,
            aad(id),
          );
          const book: Book = JSON.parse(new TextDecoder().decode(raw));
          if (book.id !== id) throw new Error("Unable to restore notebook.");
          books.push(book);
        }
        check();
        return books.sort((a, b) => b.updated - a.updated);
      }),
    save: (book: Book) =>
      serial(async () => {
        check();
        if (Platform.OS === "web") {
          web.set(scope, [book, ...(web.get(scope) ?? []).filter((b) => b.id !== book.id)]);
          return;
        }
        const { path, key } = await storage();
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
        for (const f of old) if (f instanceof File) f.delete();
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
