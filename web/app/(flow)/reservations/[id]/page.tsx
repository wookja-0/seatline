import { ReservationPage } from "@/components/pages/reservation-page";
import { Shell } from "@/components/layout/shell";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Shell variant="flow">
      <ReservationPage id={id} />
    </Shell>
  );
}
