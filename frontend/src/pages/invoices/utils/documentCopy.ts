/** A duplicate is a new document that starts from an existing one, named in the address so a refresh keeps it. */
export const copyPath = (kind: 'invoices' | 'estimates', id: number | string): string =>
  `/${kind}/new?copy=${id}`;

export const readCopyId = (params: URLSearchParams): number | null => {
  const id = Number(params.get('copy'));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
