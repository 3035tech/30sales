import { Module } from '@nestjs/common';
import { BusinessLinesController } from './business-lines.controller';
import { BusinessLinesRepository } from './business-lines.repository';
import { BusinessLinesService } from './business-lines.service';
import { AttachmentsModule } from '../attachments/attachments.module';

@Module({ imports: [AttachmentsModule], controllers: [BusinessLinesController], providers: [BusinessLinesService, BusinessLinesRepository] })
export class BusinessLinesModule {}
