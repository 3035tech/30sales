import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AgentsService } from './agents.service';
import { assistConversationSchema, assistantBusinessLineIdSchema, assistantProfileInputSchema, assistantProfilePreviewInputSchema, assistantSimulationInputSchema, assistantSimulationSessionInputSchema, assistantSettingsInputSchema, type AssistConversationInputDto, type AssistantProfileInputDto, type AssistantProfilePreviewInputDto, type AssistantSettingsInputDto, type AssistantSimulationInputDto, type AssistantSimulationSessionInputDto } from './agents.dto';

@Controller('api/v1/agents/assistant')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get()
  getSettings(@ApiRequest() request: ApiRequestDto, @Query('businessLineId', new ZodValidationPipe(assistantBusinessLineIdSchema)) businessLineId?: string) { return this.agentsService.getAssistantSettings(request, businessLineId); }

  @Put()
  saveSettings(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(assistantSettingsInputSchema)) input: AssistantSettingsInputDto) { return this.agentsService.saveAssistantSettings(request, input); }

  @Delete()
  resetLineSettings(@ApiRequest() request: ApiRequestDto, @Query('businessLineId', new ZodValidationPipe(assistantBusinessLineIdSchema)) businessLineId?: string) { return this.agentsService.resetBusinessLineAssistantSettings(request, businessLineId); }

  @Post('conversations/:id/reply-draft')
  draftConversationReply(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) conversationId: string) { return this.agentsService.draftConversationReply(request, conversationId); }

  @Post('conversations/:id/assist')
  assistConversation(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) conversationId: string, @Body(new ZodValidationPipe(assistConversationSchema)) input: AssistConversationInputDto) { return this.agentsService.assistConversation(request, conversationId, input); }

  @Post('opportunities/:id/briefing')
  generateOpportunityBriefing(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) opportunityId: string) { return this.agentsService.generateOpportunityBriefing(request, opportunityId); }

  @Post('simulator')
  simulate(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(assistantSimulationInputSchema)) input: AssistantSimulationInputDto) { return this.agentsService.simulateAssistantConversation(request, input); }

  @Get('simulator/sessions')
  listSimulationSessions(@ApiRequest() request: ApiRequestDto, @Query('businessLineId', new ZodValidationPipe(z.string().uuid())) businessLineId: string) { return this.agentsService.listAssistantSimulationSessions(request, businessLineId); }

  @Put('simulator/sessions/:id')
  saveSimulationSession(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) sessionId: string, @Body(new ZodValidationPipe(assistantSimulationSessionInputSchema)) input: AssistantSimulationSessionInputDto) { return this.agentsService.saveAssistantSimulationSession(request, sessionId, input); }

  @Delete('simulator/sessions/:id')
  deleteSimulationSession(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) sessionId: string) { return this.agentsService.deleteAssistantSimulationSession(request, sessionId); }

  @Post('simulator/audio-transcription')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 16 * 1024 * 1024, files: 1, fields: 0, parts: 1 } }))
  transcribeSimulationAudio(@ApiRequest() request: ApiRequestDto, @UploadedFile() file: { buffer?: Buffer; originalname?: string; mimetype?: string } | undefined) { return this.agentsService.transcribeSimulationAudio(request, file); }
}

const profileIdSchema = z.string().uuid();

@Controller('api/v1/agents/profiles')
export class AssistantProfilesController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get()
  list(@ApiRequest() request: ApiRequestDto, @Query('businessLineId', new ZodValidationPipe(assistantBusinessLineIdSchema)) businessLineId?: string) { return this.agentsService.listAssistantProfiles(request, businessLineId); }

  @Post()
  create(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(assistantProfileInputSchema)) input: AssistantProfileInputDto) { return this.agentsService.saveAssistantProfile(request, input); }

  @Post('preview')
  preview(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(assistantProfilePreviewInputSchema)) input: AssistantProfilePreviewInputDto) { return this.agentsService.previewAssistantProfile(request, input); }

  @Patch(':id')
  update(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(profileIdSchema)) profileId: string, @Body(new ZodValidationPipe(assistantProfileInputSchema)) input: AssistantProfileInputDto) { return this.agentsService.saveAssistantProfile(request, input, profileId); }

  @Delete(':id')
  delete(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(profileIdSchema)) profileId: string) { return this.agentsService.deleteAssistantProfile(request, profileId); }
}
