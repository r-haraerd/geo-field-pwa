import { route } from '../../router';
import { measureScreen } from './ui/screens/measure';
import { projectDetailScreen } from './ui/screens/projectDetail';
import { projectListScreen } from './ui/screens/projectList';
import { projectNewScreen } from './ui/screens/projectNew';
import { projectSettingsScreen } from './ui/screens/projectSettings';
import { testConditionsScreen } from './ui/screens/testConditions';
import { testDetailScreen } from './ui/screens/testDetail';
import { testSettingsScreen } from './ui/screens/testSettings';
import { readingEditScreen } from './ui/screens/readingEdit';
import { projectDataScreen } from './ui/screens/projectData';
import { importBackupScreen } from './ui/screens/importBackup';

export function registerPermeabilityRoutes(): void {
  route('/permeability', projectListScreen);
  route('/permeability/projects/new', projectNewScreen);
  route('/permeability/import', importBackupScreen);
  route('/permeability/projects/:projectId/data', projectDataScreen);
  route('/permeability/projects/:projectId/settings', projectSettingsScreen);
  route('/permeability/projects/:projectId', projectDetailScreen);
  route('/permeability/tests/:testId', testDetailScreen);
  route('/permeability/tests/:testId/conditions', testConditionsScreen);
  route('/permeability/tests/:testId/measure', measureScreen);
  route('/permeability/tests/:testId/settings', testSettingsScreen);
  route('/permeability/readings/:readingId', readingEditScreen);
}
