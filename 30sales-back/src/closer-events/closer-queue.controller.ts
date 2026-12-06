import { Controller, Get, Query } from '@nestjs/common';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { listCloserQueueSchema, type ListCloserQueueQueryDto } from './closer-events.dto';
import { CloserQueueService } from './closer-queue.service';

@Controller('api/v1/closer-queue')
export class CloserQueueController {
  constructor(private readonly closerQueue: CloserQueueService) {}

  @Get()
  list(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(listCloserQueueSchema)) query: ListCloserQueueQueryDto) {
    return this.closerQueue.list(request, query);
  }
}
