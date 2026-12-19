import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  storage: new Map<string, string>(), size: 12, reads: [] as { offset: number; length: number }[], closes: vi.fn(),
  session: { id: 'session', status: 'OPEN', mediaId: null as string | null, chunkBytes: 5, parts: {} as Record<string, { size: number }> },
  api: vi.fn(), arrayBuffer: vi.fn<() => Promise<ArrayBuffer>>(), os: 'android',
}));
vi.mock('../../mobile/node_modules/react-native/index.js', () => ({ Platform: { get OS() { return mock.os; } } }));
vi.mock('../../mobile/node_modules/@react-native-async-storage/async-storage/lib/commonjs/index.js', () => ({ default: {
  getItem: async (key: string) => mock.storage.get(key) ?? null,
  setItem: async (key: string, value: string) => { mock.storage.set(key, value); },
  removeItem: async (key: string) => { mock.storage.delete(key); },
} }));
vi.mock('../../mobile/node_modules/expo-crypto/build/Crypto.js', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: async (_: string, text: string) => text, randomUUID: () => 'upload-id' }));
vi.mock('../../mobile/node_modules/expo-file-system/src/index.ts', () => ({
  FileMode: { ReadOnly: 'r' },
  File: class {
    get size() { return mock.size; }
    arrayBuffer() { return mock.arrayBuffer(); }
    slice() { throw new Error('Whole-file allocation is forbidden'); }
    bytesSync() { throw new Error('Whole-file allocation is forbidden'); }
    open() { return { offset: 0, readBytes(length: number) { mock.reads.push({ offset: this.offset, length }); return new Uint8Array(length); }, close: mock.closes }; }
  },
}));
vi.mock('../../mobile/src/lib/request-deadline',()=>({withRequestDeadline:(operation:(signal:AbortSignal)=>Promise<unknown>)=>operation(new AbortController().signal)}));
vi.mock('../../mobile/src/lib/api', () => ({ api: mock.api,ApiError:class extends Error{constructor(readonly status:number,readonly code:string,message:string){super(message);}} }));
import { uploadMessageFile } from '../../mobile/src/lib/message-upload';
const file = { localId: 'draft-1', uri: 'file:///cache/image', name: 'photo.jpg', mimeType: 'image/jpeg' };
const MiB = 1024 * 1024;
function largeMessage() {
  mock.size = 8 * MiB + 1;
  mock.session.chunkBytes = 5 * MiB;
}
function resumeMessage() {
  // Crypto.digestStringAsync returns its input in this fixture.
  mock.storage.set('k1.message-upload.student.message:student:draft-1:photo.jpg:12', 'saved-id');
}
beforeEach(() => {
  mock.storage.clear(); mock.reads = []; mock.size = 12; mock.closes.mockClear(); mock.os = 'android';
  mock.arrayBuffer.mockReset().mockImplementation(async () => new ArrayBuffer(mock.size));
  mock.session = { id: 'session', status: 'OPEN', mediaId: null, chunkBytes: 5, parts: {} }; mock.api.mockReset();
  mock.api.mockImplementation(async (path: string) => path.endsWith('/complete') ? { id: 'media-1' } : path === '/v1/media/message-uploads' ? mock.session : {});
});
describe('single-request private message uploads', () => {
  it.each([
    [12, 'photo.jpg', 'image/jpeg'],
    [8 * MiB, 'voice #1.m4a', 'audio/mp4'],
  ] as const)('sends a fresh %i-byte attachment once, with the original name and content type', async (size, name, mimeType) => {
    mock.size = size;
    const progress = vi.fn();
    mock.api.mockResolvedValueOnce({ id: 'private-media', kind: 'message', private: true });
    expect(await uploadMessageFile('student', { ...file, name, mimeType }, progress)).toBe('private-media');
    expect(mock.arrayBuffer).toHaveBeenCalledOnce();
    expect(mock.api).toHaveBeenCalledExactlyOnceWith('/v1/media?kind=message&name=' + encodeURIComponent(name), expect.objectContaining({
      method: 'POST', headers: { 'Content-Type': mimeType }, body: expect.any(ArrayBuffer), onUploadProgress: progress,
    }));
    expect(mock.api.mock.calls[0]?.[1].body.byteLength).toBe(size);
    expect(progress).toHaveBeenLastCalledWith(1);
    expect(mock.storage.size).toBe(0);
    expect(mock.reads).toHaveLength(0);
  });
  it('requires a private message receipt and never resends ambiguous uploads as multipart', async () => {
    mock.api.mockResolvedValueOnce({ id: 'public-media', kind: 'message', private: false });
    const progress = vi.fn();
    await expect(uploadMessageFile('student', file, progress)).rejects.toThrow('Could not confirm private upload');
    expect(mock.api).toHaveBeenCalledOnce();
    expect(progress).not.toHaveBeenCalledWith(1);
  });
  it('rejects changes in the file between inspection and transfer', async () => {
    mock.arrayBuffer.mockResolvedValueOnce(new ArrayBuffer(11));
    await expect(uploadMessageFile('student', file, vi.fn())).rejects.toThrow('The file changed');
    expect(mock.api).not.toHaveBeenCalled();
  });
});
describe('bounded native message uploads', () => {
  it('uses a bounded file handle immediately above the 8 MiB single-request limit', async () => {
    largeMessage();
    expect(await uploadMessageFile('student', file, vi.fn())).toBe('media-1');
    expect(mock.arrayBuffer).not.toHaveBeenCalled();
    expect(mock.reads).toEqual([{ offset: 0, length: 5 * MiB }, { offset: 5 * MiB, length: 3 * MiB + 1 }]);
    expect(mock.closes).toHaveBeenCalledOnce();
    expect(mock.storage.size).toBe(0);
  });
  it('resumes even a small attachment using the saved ID and closes the native handle', async () => {
    resumeMessage();
    const progress = vi.fn(); expect(await uploadMessageFile('student', file, progress)).toBe('media-1');
    expect(JSON.parse(mock.api.mock.calls[0]?.[1].body).uploadId).toBe('saved-id');
    expect(mock.arrayBuffer).not.toHaveBeenCalled();
    expect(mock.reads).toEqual([{ offset: 0, length: 5 }, { offset: 5, length: 5 }, { offset: 10, length: 2 }]);
    expect(mock.closes).toHaveBeenCalledOnce(); expect(progress).toHaveBeenLastCalledWith(1); expect(mock.storage.size).toBe(0);
  });
  it('skips complete chunks and seeks to remaining bytes', async () => {
    resumeMessage();
    mock.session.parts = { '1': { size: 5 }, '2': { size: 5 } }; await uploadMessageFile('student', file, vi.fn());
    expect(mock.reads).toEqual([{ offset: 10, length: 2 }]);
    expect(mock.api.mock.calls.some(([path]) => String(path).endsWith('/parts/1'))).toBe(false);
  });
  it('settles only the failed pair, closes the native file and retains a retry id', async () => {
    largeMessage();
    mock.size = 14 * MiB;
    mock.api.mockImplementation(async (path: string) => { if (path.includes('/parts/')) throw new Error('Network unavailable'); return mock.session; });
    await expect(uploadMessageFile('student', file, vi.fn())).rejects.toThrow('Network unavailable');
    expect(mock.closes).toHaveBeenCalledOnce();
    expect(mock.reads).toEqual([{offset:0,length:5*MiB},{offset:5*MiB,length:5*MiB}]);
    expect(mock.api.mock.calls.some(([path])=>String(path).endsWith('/complete'))).toBe(false);
    expect(mock.storage.size).toBe(1);
  });
  it('keeps the upload id when restoring a draft out of cache', async () => {
    largeMessage();
    mock.api.mockImplementation(async (path: string) => { if (path.includes('/parts/')) throw new Error('Network unavailable'); return mock.session; });
    await expect(uploadMessageFile('student', file, vi.fn())).rejects.toThrow();
    await expect(uploadMessageFile('student', { ...file, uri: 'file:///documents/draft' }, vi.fn())).rejects.toThrow();
    expect(mock.storage.size).toBe(1);
  });
});

it('sends direct chunks to R2 and confirms them with the API without proxying bytes',async()=>{
 Object.assign(mock.session,{transport:'direct'});
 const fetch=vi.fn(async()=>new Response('',{status:200}));vi.stubGlobal('fetch',fetch);
 mock.api.mockImplementation(async(path:string)=>path.endsWith('/complete')?{id:'media-1'}:path==='/v1/media/message-uploads'?mock.session:path.endsWith('/url')?{url:'https://'+'a'.repeat(32)+'.r2.cloudflarestorage.com/kampusone-private/reserved?X-Amz-Signature=fixture',headers:{'Content-Type':'application/octet-stream'}}:{});
 try{
  expect(await uploadMessageFile('student',file,vi.fn(),'message','provided-id')).toBe('media-1');
  expect(JSON.parse(mock.api.mock.calls[0]?.[1].body).uploadId).toBe('provided-id');
  expect(mock.arrayBuffer).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(mock.api.mock.calls.filter(([,opts])=>opts?.method==='PUT')).toHaveLength(0);
  expect(mock.api.mock.calls.filter(([path])=>String(path).endsWith('/confirm'))).toHaveLength(3);
  expect(mock.reads.every(r=>r.length<=5)).toBe(true);
 }finally{vi.unstubAllGlobals();}
});

it('closes the file and preserves upload identity when the user cancels between chunks',async()=>{
 const controller=new AbortController();
 mock.api.mockImplementation(async(path:string)=>{if(path.includes('/parts/'))controller.abort();return mock.session;});
 await expect(uploadMessageFile('student',file,vi.fn(),'resource',undefined,controller.signal)).rejects.toBeDefined();
 expect(mock.closes).toHaveBeenCalledOnce();expect(mock.reads).toHaveLength(1);expect(mock.storage.size).toBe(1);
 expect(mock.api.mock.calls.some(([path])=>String(path).endsWith('/complete'))).toBe(false);
});
