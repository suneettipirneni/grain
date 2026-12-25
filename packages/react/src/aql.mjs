"use client";
import { createContext, createElement, useContext } from "react";
const Context = createContext(null);

export function QueryProvider({ session, children }) {
  return createElement(Context.Provider, { value: session }, children);
}

export function useQuery(query) {
  const session = useContext(Context);
  if (!session) throw Error("useQuery requires a QueryProvider");
  return session.read(query);
}
