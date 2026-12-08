import { Module } from '@nestjs/common';
import { R2StorageService } from './r2-storage.service';
import { MediaR2SyncService } from './media-r2-sync.service';

@Module({
  providers: [R2StorageService, MediaR2SyncService],
  exports: [R2StorageService, MediaR2SyncService],
})
export class R2StorageModule {}
