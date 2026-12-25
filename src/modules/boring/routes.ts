import { route } from '../../router';
import { RECORD_KEYS } from './domain/types';
import { holeDetailScreen } from './ui/screens/holeDetail';
import { holeCrewScreen, holeHeaderScreen } from './ui/screens/holeHeader';
import { importBackupScreen } from './ui/screens/importBackup';
import { projectDataScreen } from './ui/screens/projectData';
import { projectDetailScreen } from './ui/screens/projectDetail';
import { projectListScreen } from './ui/screens/projectList';
import { projectNewScreen } from './ui/screens/projectNew';
import { officeFormScreen, recordFormScreen } from './ui/screens/recordForms';
import { recordListScreen } from './ui/screens/recordList';

export function registerBoringRoutes(): void {
  route('/boring', projectListScreen);
  route('/boring/projects/new', projectNewScreen);
  route('/boring/import', importBackupScreen);
  route('/boring/projects/:projectId/data', projectDataScreen);
  route('/boring/projects/:projectId', projectDetailScreen);
  route('/boring/holes/:holeId', holeDetailScreen);
  route('/boring/holes/:holeId/header', holeHeaderScreen);
  route('/boring/holes/:holeId/crew', holeCrewScreen);
  route('/boring/holes/:holeId/core', recordListScreen('core'));
  route('/boring/holes/:holeId/class', recordListScreen('class'));
  route('/boring/holes/:holeId/runs/:recordId/core', officeFormScreen('core'));
  route('/boring/holes/:holeId/layers/:recordId/class', officeFormScreen('class'));
  for (const key of RECORD_KEYS) {
    route(`/boring/holes/:holeId/${key}`, recordListScreen(key));
    route(`/boring/holes/:holeId/${key}/:recordId`, recordFormScreen(key));
  }
}
