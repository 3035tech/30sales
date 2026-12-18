import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { FollowUpsService } from './follow-ups.service';
import { createFollowUpSequenceSchema, enrollLeadSchema, listEnrollmentsSchema, type CreateFollowUpSequenceDto, type EnrollLeadDto, type ListEnrollmentsDto } from './follow-ups.dto';
import { z } from 'zod';

const uuidParamSchema = z.string().uuid();

@Controller('api/v1/follow-up-sequences')
export class FollowUpsController {
  constructor(private readonly service: FollowUpsService) {}

  @Get()
  list(@ApiRequest() request: ApiRequestDto) { return this.service.listSequences(request); }

  @Post()
  create(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(createFollowUpSequenceSchema)) dto: CreateFollowUpSequenceDto) { return this.service.createSequence(request, dto); }

  @Delete(':id')
  delete(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string) { return this.service.deleteSequence(request, id); }

  @Post('enrollments')
  enroll(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(enrollLeadSchema)) dto: EnrollLeadDto) { return this.service.enrollLead(request, dto); }

  @Get('enrollments')
  listEnrollments(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(listEnrollmentsSchema)) query: ListEnrollmentsDto) { return this.service.listEnrollments(request, query); }

  @Delete('enrollments/:id')
  stopEnrollment(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(uuidParamSchema)) id: string) { return this.service.stopEnrollment(request, id); }
}
