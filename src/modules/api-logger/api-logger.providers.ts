import { LogModel } from '@models/logs.model';
import { LOG_REPOSITORY } from '@config/constants';

export const apiLoggerProviders = [
  {
    provide: LOG_REPOSITORY,
    useValue: LogModel,
  },
];
