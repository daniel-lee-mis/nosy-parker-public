import Workspace from './workspace';
import releases from '../lib/releases.json';

export default function Home() {
  return <Workspace serviceVersion={releases[0].version} />;
}
