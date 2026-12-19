// Only the signed build recorded at deploy time can be served. The bucket is
// private. No arbitrary object key, header or redirect comes from the client.
export function downloadHandler({ filename, sha256, size, chunks }) {
  return { async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/' + filename) return new Response('File unavailable', { status:404 });
    if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    const etag = '"' + sha256 + '"';
    const headers = new Headers({
      'Accept-Ranges':'bytes', 'Content-Disposition':'attachment; filename="'+filename+'"',
      'Content-Type':'application/vnd.android.package-archive','X-Content-Type-Options':'nosniff',
      'Cache-Control':'public, max-age=86400, immutable, no-transform','ETag':etag,
      'X-Checksum-SHA256':sha256
    });
    if(request.headers.get('If-None-Match')===etag) return new Response(null,{status:304,headers});
    let start=0, end=size-1, status=200;
    const range=request.headers.get('Range'), ifRange=request.headers.get('If-Range');
    if (range && (!ifRange || ifRange===etag)) {
      const match=/^bytes=(\d*)-(\d*)$/.exec(range);
      if(match && (match[1] || match[2])){
        start=match[1] ? Number(match[1]) : Math.max(0,size-Number(match[2]));
        if (match[1] && match[2]) end=Math.min(end,Number(match[2]));
        if (start>end) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
        headers.set('Content-Range','bytes '+start+'-'+end+'/'+size);
        status=206;
      }
    }
    const length=end-start+1;
    headers.set('Content-Length',String(length));
    if(request.method==='HEAD')return new Response(null,{status,headers});
    const stream = new FixedLengthStream(length);
    async function pump(){
      let position=0;
      for(const {key,md5,bytes} of chunks) {
        if(position>end) break;
        if (position+bytes>start) {
          const offset=Math.max(start-position,0);
          const part=await env.RELEASES.get(key,{range:{offset,length:Math.min(bytes,end-position+1)-offset}});
          if(!part || part.etag!==md5 || part.size!==bytes) throw Error('Release part unavailable');
          await part.body.pipeTo(stream.writable,{preventClose:true});
        }
        position+=bytes;
      }
      await stream.writable.close();
    }
    void pump().catch(error=>stream.writable.abort(error).catch(()=>{}));
    return new Response(stream.readable,{status,headers});
  }};
}
