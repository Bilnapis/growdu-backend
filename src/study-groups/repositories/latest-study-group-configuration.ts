export function latestStudyGroupConfigurationId(groupAlias: string): string {
  return `(
    SELECT configuration.id
    FROM study_group_configurations configuration
    WHERE configuration.study_group_id = ${groupAlias}.id
      AND configuration.tenant_id = ${groupAlias}.tenant_id
      AND configuration.superseded_at IS NULL
    ORDER BY configuration.effective_from DESC, configuration.created_at DESC
    LIMIT 1
  )`;
}
