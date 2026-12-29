export const KEY = "k1-look";
/** Runs before the first paint, so a dark dashboard never flashes white. It repeats the rule above in one line. */
export const lookScript = `try{var l=localStorage.getItem("${KEY}");if(l==="dark"||l==="device"&&matchMedia("(prefers-color-scheme: dark)").matches)document.currentScript.parentElement.setAttribute("data-look","dark")}catch(e){}`;
