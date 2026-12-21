"use client";
import { createContext, useContext } from "react";

// APP_VERSION은 서버가 실행 시점 env에서 읽어 넘긴다(같은 이미지로 v1/v2, docs/istio.md 9)
export const AppVersionContext = createContext("v1");
export const useAppVersion = () => useContext(AppVersionContext);

// PAYMENT_MIN_REMAINING(초). payment와 같은 값을 실행 시점 env로 받는다(test-overrides에서 5s)
export const MinRemainingContext = createContext(30);
export const useMinRemaining = () => useContext(MinRemainingContext);
