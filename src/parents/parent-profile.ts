import { EntityStatus } from '../common/enums/entity-status.enum.js';
import type { CreateParentDto } from './dto/parent-input.dto.js';

export function newParentProfile(
  tenantId: string,
  profile: Pick<
    CreateParentDto,
    'name' | 'contactEmail' | 'phoneNumber' | 'status'
  >,
) {
  return {
    ...profile,
    tenantId,
    userId: null,
    status: profile.status ?? EntityStatus.Active,
  };
}
