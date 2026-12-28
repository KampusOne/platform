#!/usr/bin/env python3
"""Local-only, operator-authorized encoding. Never uploads or opens the network."""
import argparse, hashlib, json, pathlib, re, subprocess
def probe(path):
    return json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height:stream_side_data=rotation','-of','json',str(path)]))['streams'][0]
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('source', type=pathlib.Path, help='An authorized original local video')
p.add_argument('--media-id',required=True)
p.add_argument('--source-object-key',required=True,help='Existing original private R2 key')
p.add_argument('--source-etag',required=True,help='Verified current original object ETag')
p.add_argument('--output',type=pathlib.Path,required=True)
a=p.parse_args()
if not re.fullmatch('[a-fA-F0-9-]{36}',a.media_id) or not a.source.is_file() or a.source_object_key.startswith('bunny:') or not a.source_etag.strip('"'):
    p.error('Supply a local video and its verified R2 media identity')
a.output.mkdir(parents=True,exist_ok=False)
version=hashlib.sha256(json.dumps([a.source_object_key,a.source_etag.strip('"')],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
info=probe(a.source)
short=min(info['width'],info['height'])
entries=[]
for q,video_rate,buf in [(480,'900k','1800k'),(720,'1800k','3600k'),(1080,'3500k','7000k')]:
    if short<q: continue
    dest=a.output/f'{q}.mp4'
    scale=f"scale=w='if(gte(iw,ih),-2,{q})':h='if(gte(iw,ih),{q},-2)'"
    subprocess.run(['ffmpeg','-nostdin','-v','error','-i',str(a.source),'-map','0:v:0','-map','0:a:0?','-vf',scale,'-c:v','libx264','-preset','medium','-crf','23','-maxrate',video_rate,'-bufsize',buf,'-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart','-map_metadata','-1',str(dest)],check=True)
    actual=probe(dest)
    if min(actual['width'],actual['height'])!=q: raise RuntimeError(f'{q}p output does not match')
    entries.append({'localFile':dest.name,'objectKey':f'tutorial-renditions/{a.media_id.lower()}/{version}/{q}.mp4','contentType':'video/mp4','customMetadata':{'sourceVersion':version,'sourceId':a.media_id.lower(),'quality':str(q),'width':str(actual['width']),'height':str(actual['height'])},'bytes':dest.stat().st_size,'sha256':hashlib.file_digest(dest.open('rb'),'sha256').hexdigest()})
(a.output/'private-upload-plan.json').write_text(json.dumps(entries,indent=2)+'\n')
print(f'Prepared {len(entries)} actual variants. Nothing was uploaded.')
