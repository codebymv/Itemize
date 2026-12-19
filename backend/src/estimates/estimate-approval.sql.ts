export const approvalMethod = (alias: string) => `(SELECT a.method FROM estimate_approvals a
  JOIN estimate_matching_deliveries m USING (organization_id, estimate_id, delivery_id)
  WHERE a.estimate_id=${alias}.id AND a.organization_id=${alias}.organization_id)`;
export const effectiveStatus = (alias: string) => `CASE WHEN ${alias}.status='accepted' AND ${approvalMethod(alias)} IS NULL
  THEN 'unknown' ELSE ${alias}.status END`;
