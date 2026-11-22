import { PushSubscriptionModel } from '../../models';
import { PUSH_SUBSCRIPTION_REPOSITORY } from '../../config/constants';

export const webPushProviders = [
  {
    provide: PUSH_SUBSCRIPTION_REPOSITORY,
    useValue: PushSubscriptionModel,
  },
];
