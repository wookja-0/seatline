import { DataTable } from "@/components/ui/data-table";
import { showTotals } from "@/lib/admin";
import { count, dateTime, percent, won } from "@/lib/format";
import type { SalesReport } from "@/lib/types";

export function ShowSalesTable({ report }: { report: SalesReport }) {
  const t = showTotals(report);
  return (
    <DataTable
      bare
      head={
        <tr>
          <th scope="col" className="w-[26%]">
            회차 (KST)
          </th>
          <th scope="col" className="w-[12%] !text-right">
            판매
          </th>
          <th scope="col" className="w-[12%] !text-right">
            잔여
          </th>
          <th scope="col" className="w-[14%] !text-right">
            판매율
          </th>
          <th scope="col" className="w-[22%] !text-right">
            매출
          </th>
          <th scope="col" className="w-[14%] !text-right">
            결제 실패
          </th>
        </tr>
      }
      foot={
        <tr>
          <th scope="row">합계</th>
          <td className="num text-right">{count(t.sold)}</td>
          <td className="num text-right">{count(t.left)}</td>
          <td className="num text-right">{percent(t.rate)}</td>
          <td className="num text-right">{won(t.revenue)}</td>
          <td className="num text-right text-brand-strong">{count(t.paymentFailures)}</td>
        </tr>
      }
    >
      {report.shows.map((s) => (
        <tr key={s.showId} data-testid={`show-sales-${s.showId}`}>
          <th scope="row" className="num whitespace-nowrap">
            {dateTime(s.startsAt)}
          </th>
          <td className="num text-right">{count(s.sold)}</td>
          <td className="num text-right">{count(s.left)}</td>
          <td className="num text-right">{percent(s.rate)}</td>
          <td className="num text-right">{won(s.revenue)}</td>
          <td className="num text-right text-brand-strong">{count(s.paymentFailures)}</td>
        </tr>
      ))}
    </DataTable>
  );
}
