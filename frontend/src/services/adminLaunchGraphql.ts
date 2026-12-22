import { graphqlMutationRequest, graphqlRequest } from './graphqlClient';

export type LaunchEnrollment = {
  capability: string;
  enabled: boolean;
  /** False once the expiry has passed. */
  active: boolean;
  expiresAt: string | null;
  reason: string;
  updatedAt: string;
};

export type LaunchOrganization = {
  organizationId: number;
  name: string;
  ownerEmail: string | null;
  /** Predates the launch policy and keeps every tool. */
  grandfathered: boolean;
  plan: string;
  subscriptionStatus: string;
  cardOnFile: boolean;
  enrollments: LaunchEnrollment[];
};

export type LaunchPilot = {
  capability: string;
  /** Anyone can open it by buying a plan. */
  selfServe: boolean;
  open: boolean;
  ready: boolean;
  needsCard: boolean;
};

export type LaunchEnvironment = {
  signupMode: string;
  preserving: boolean;
  defaultSet: string[];
  disabled: string[];
  operatorAvailable: boolean;
  canApprove: boolean;
  visitorAssistant: boolean;
  pilots: LaunchPilot[];
};

const organizationFields = `organizationId name ownerEmail grandfathered plan subscriptionStatus cardOnFile
  enrollments { capability enabled active expiresAt reason updatedAt }`;

export const getLaunchEnvironment = async (): Promise<LaunchEnvironment> => {
  const data = await graphqlRequest<{ adminLaunchEnvironment: LaunchEnvironment }, Record<string, never>>(
    `query AdminLaunchEnvironment {
      adminLaunchEnvironment {
        signupMode preserving defaultSet disabled operatorAvailable visitorAssistant canApprove
        pilots { capability selfServe open ready needsCard }
      }
    }`, {},
  );
  return data.adminLaunchEnvironment;
};

export const searchLaunchOrganizations = async (search: string): Promise<LaunchOrganization[]> => {
  const data = await graphqlRequest<{ adminLaunchOrganizations: LaunchOrganization[] }, { search: string }>(
    `query AdminLaunchOrganizations($search: String!) {
      adminLaunchOrganizations(search: $search) { ${organizationFields} }
    }`, { search },
  );
  return data.adminLaunchOrganizations;
};

export const setLaunchEnrollment = async (input: {
  organizationId: number; capability: string; enabled: boolean; reason: string;
}): Promise<LaunchOrganization> => {
  const data = await graphqlMutationRequest<{ setAdminLaunchEnrollment: LaunchOrganization }, { input: typeof input }>(
    `mutation SetAdminLaunchEnrollment($input: SetLaunchEnrollmentInput!) {
      setAdminLaunchEnrollment(input: $input) { ${organizationFields} }
    }`, { input },
  );
  return data.setAdminLaunchEnrollment;
};
