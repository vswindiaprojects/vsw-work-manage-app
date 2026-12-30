import LocalWorkspaceGate from '../../src/LocalWorkspaceGate';

export const metadata = {
  title: 'Super Admin Portal | WorkSphere',
  description: 'Sign in to the WorkSphere Super Admin Global dashboard.',
};

export default function SuperAdminPortalPage() {
  return <LocalWorkspaceGate portal="super-admin" />;
}
