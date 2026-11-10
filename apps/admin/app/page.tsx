import { ClinicWorkspace } from '../components/clinic-workspace';

export default function HomePage() {
  return (
    <ClinicWorkspace
      portfolio={process.env.NEXT_PUBLIC_WORKSPACE_MODE !== 'clinic'}
    />
  );
}
