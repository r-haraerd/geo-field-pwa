import { route } from '../../router';
import { measureScreen } from './ui/screens/measure';
import { measurementEditScreen } from './ui/screens/measurementEdit';
import { pointDetailScreen } from './ui/screens/pointDetail';
import { pointRecordsScreen } from './ui/screens/pointRecords';
import { pointSettingsScreen } from './ui/screens/pointSettings';
import { importBackupScreen } from './ui/screens/importBackup';
import { projectDataScreen } from './ui/screens/projectData';
import { projectDetailScreen } from './ui/screens/projectDetail';
import { projectListScreen } from './ui/screens/projectList';
import { projectNewScreen } from './ui/screens/projectNew';
import { projectSettingsScreen } from './ui/screens/projectSettings';

export function registerConeRoutes(): void {
  route('/cone', projectListScreen);
  route('/cone/projects/new', projectNewScreen);
  route('/cone/import', importBackupScreen);
  route('/cone/projects/:projectId/data', projectDataScreen);
  route('/cone/projects/:projectId/settings', projectSettingsScreen);
  route('/cone/projects/:projectId', projectDetailScreen);
  route('/cone/points/:pointId', pointDetailScreen);
  route('/cone/points/:pointId/measure', measureScreen);
  route('/cone/points/:pointId/records', pointRecordsScreen);
  route('/cone/points/:pointId/settings', pointSettingsScreen);
  route('/cone/measurements/:measurementId', measurementEditScreen);
}
