import type { ReactNode } from "react";

// bare: Card 안에 넣는 표(회차별 현황). 바깥 테두리·머리글 배경 없이, 셀 패딩 14
const BARE =
  "w-full min-w-[760px] border-separate border-spacing-0 text-[15px] [&_th]:text-left [&_thead_th]:px-3.5 [&_thead_th]:py-3 [&_thead_th]:text-[13px] [&_thead_th]:font-semibold [&_thead_th]:text-ink-muted [&_thead_th]:border-b [&_thead_th]:border-line [&_tbody_:is(td,th)]:p-3.5 [&_tbody_:is(td,th)]:border-b [&_tbody_:is(td,th)]:border-line [&_tbody_th]:font-semibold [&_tbody_tr:last-child>*]:border-b-0";

export function DataTable({
  head,
  children,
  foot,
  bare,
}: {
  head: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
  bare?: boolean;
}) {
  if (bare) {
    return (
      <div className="overflow-x-auto">
        <table className={BARE}>
          <thead>{head}</thead>
          <tbody>{children}</tbody>
          {foot && (
            <tfoot className="[&_:is(td,th)]:p-3.5 [&_:is(td,th)]:border-t [&_:is(td,th)]:border-line-strong [&_td]:font-semibold [&_th]:font-bold">
              {foot}
            </tfoot>
          )}
        </table>
      </div>
    );
  }
  return (
    <div className="bg-white border border-line rounded-card overflow-x-auto">
      <table className="w-full min-w-[820px] border-separate border-spacing-0 text-[15px] [&_th]:text-left [&_thead_th]:bg-surface [&_thead_th]:px-5 [&_thead_th]:py-3.5 [&_thead_th]:text-[13px] [&_thead_th]:font-bold [&_thead_th]:text-ink-muted [&_tbody_td]:px-5 [&_tbody_td]:py-4 [&_tbody_td]:border-b [&_tbody_td]:border-line [&_tbody_th]:px-5 [&_tbody_th]:py-4 [&_tbody_th]:border-b [&_tbody_th]:border-line [&_tbody_tr:last-child>*]:border-b-0">
        <thead>{head}</thead>
        <tbody>{children}</tbody>
        {foot && (
          <tfoot className="[&_td]:border-t [&_td]:border-line-strong [&_td]:font-bold [&_td]:px-5 [&_td]:py-4">
            {foot}
          </tfoot>
        )}
      </table>
    </div>
  );
}
