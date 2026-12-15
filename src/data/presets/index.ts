import type { ProjectProfile } from '../../core/types/project-profile';
import shonenAction from './shonen-action.json';
import seinenNoir from './seinen-noir.json';
import webtoonModern from './webtoon-modern.json';

export const PROJECT_PRESETS: ProjectProfile[] = [
  shonenAction as ProjectProfile,
  seinenNoir as ProjectProfile,
  webtoonModern as ProjectProfile,
];
