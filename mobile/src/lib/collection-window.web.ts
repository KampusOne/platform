// Browser-only. Android always uses the embedded checkout route.
export async function openCollectionWindow(_owner:string,href:string){
  const url=new URL(href);
  if(!/^https:\/\/(sandbox-)?checkout\.bachs\.io$/.test(url.origin)||url.username||url.password)throw Error('Invalid checkout');
  window.open(href,'_blank','noopener,noreferrer');
}
