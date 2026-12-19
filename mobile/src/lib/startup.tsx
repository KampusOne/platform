import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

type Startup = {
  introFinished: boolean;
  finishIntro: () => void;
  homeReady: boolean;
  markHomeReady: () => void;
};
const Context = createContext<Startup>({
  introFinished: true,
  finishIntro: () => undefined,
  homeReady: false,
  markHomeReady: () => undefined,
});

/** Readiness belongs to the actual screen, never to an arbitrary splash timer. */
export function StartupProvider({ children }: { children: ReactNode }) {
  const [introFinished, setIntroFinished] = useState(false);
  const finishIntro = useCallback(() => setIntroFinished(true), []);
  const [homeReady, setHomeReady] = useState(false);
  const markHomeReady = useCallback(() => setHomeReady(true), []);
  const value = useMemo(
    () => ({ homeReady, markHomeReady, introFinished, finishIntro }),
    [homeReady, markHomeReady, introFinished, finishIntro],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useStartup() {
  return useContext(Context);
}
