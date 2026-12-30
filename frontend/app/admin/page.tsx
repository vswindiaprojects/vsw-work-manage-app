import LocalWorkspaceGate from '../../src/LocalWorkspaceGate';

export const metadata = {
  title: 'Company Admin Portal | WorkSphere',
  description: 'Sign in to the WorkSphere Company Admin workspace.',
};

export default function AdminPortalPage() {
  return <LocalWorkspaceGate portal="admin" />;
}
