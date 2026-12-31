/** The app's name is one word with a K. Models, and people who dictate, like to split it. What Noah and Kira write passes here. */
/** The small backup model also bends it: on 31 December it welcomed people to "KampenOne". */
export const ourName = (text: string) => text.replace(/(^|[^\w/.@:-])(?:(?:Campus|CAMPUS|Kamp[a-z]{0,4}|KAMP[A-Z]{0,4})[ \u00a0\u2011-]?(?:One|ONE)|Kamp[a-z]{0,4}one)(?![\w@/-]|\.(?:app|com)\b)/g, "$1KampusOne");
