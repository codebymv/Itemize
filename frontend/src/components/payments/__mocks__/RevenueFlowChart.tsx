/**
 * Stands in for the chart in tests that call `vi.mock('@/components/payments/RevenueFlowChart')`.
 * It is a file of its own because a page asks for the chart and its switches in one go. Of two requests at the same
 * moment, a replacement written inside the test answers only the first; the second gets the real chart.
 */
export const RevenueFlowSeriesControls = ({ booked }: { booked: boolean }) => <p>{booked ? 'Booked, received, refunds' : 'Received, refunds'}</p>;
export const RevenueFlowChart = ({ booked, visibleSeries }: { booked: boolean; visibleSeries: string[] }) => <p>Chart {booked ? 'with' : 'without'} sales: {visibleSeries.join()}</p>;
