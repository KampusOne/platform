/** The app's name is one word with a K. Models, and people who dictate, like to split it. What Noah and Kira write passes here. */
export const ourName = (text: string) => text.replace(/(^|[^\w/.@:-])(?:Campus|Kampus|CAMPUS|KAMPUS)[ \u00a0\u2011-]?(?:One|ONE)(?![\w@/-]|\.(?:app|com)\b)/g, "$1KampusOne");
