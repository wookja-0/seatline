// Pretendard Variable 셀프호스팅(SIL OFL 1.1). CDN을 쓰지 않는다.
import localFont from "next/font/local";

export const pretendard = localFont({
  src: "../node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2",
  weight: "45 920",
  display: "swap",
  variable: "--font-pretendard",
});
