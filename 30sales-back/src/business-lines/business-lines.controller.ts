import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UploadedFile, UseInterceptors, StreamableFile, Res } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { IncomingMediaFile } from '../inbox/outbound-media';
import { BUSINESS_LINES_API_PATH } from '../auth/authorization.constants';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { businessLineIdSchema, createBusinessLineSchema, setBusinessLineMembersSchema, updateBusinessLineProposalProfileSchema, updateBusinessLineProposalTemplateSchema, updateBusinessLineSchema, type CreateBusinessLineDto, type SetBusinessLineMembersDto, type UpdateBusinessLineDto, type UpdateBusinessLineProposalProfileDto, type UpdateBusinessLineProposalTemplateDto } from './business-lines.dto';
import { BusinessLinesService } from './business-lines.service';

@Controller(BUSINESS_LINES_API_PATH)
export class BusinessLinesController {
  constructor(private readonly businessLines: BusinessLinesService) {}

  @Get()
  list(@ApiRequest() request: ApiRequestDto) { return this.businessLines.list(request); }

  @Post()
  create(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(createBusinessLineSchema)) input: CreateBusinessLineDto) { return this.businessLines.create(request, input); }

  @Patch(':businessLineId')
  update(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string, @Body(new ZodValidationPipe(updateBusinessLineSchema)) input: UpdateBusinessLineDto) { return this.businessLines.update(request, businessLineId, input); }

  @Get(':businessLineId/members')
  members(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string) { return this.businessLines.listMembers(request, businessLineId); }

  @Put(':businessLineId/members')
  setMembers(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string, @Body(new ZodValidationPipe(setBusinessLineMembersSchema)) input: SetBusinessLineMembersDto) { return this.businessLines.setMembers(request, businessLineId, input); }

  @Get(':businessLineId/proposal-profile')
  proposalProfile(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string) { return this.businessLines.proposalProfile(request, businessLineId); }

  @Put(':businessLineId/proposal-profile')
  updateProposalProfile(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string, @Body(new ZodValidationPipe(updateBusinessLineProposalProfileSchema)) input: UpdateBusinessLineProposalProfileDto) { return this.businessLines.updateProposalProfile(request, businessLineId, input); }

  @Get(':businessLineId/proposal-template')
  proposalTemplate(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string) { return this.businessLines.proposalTemplate(request, businessLineId); }

  @Put(':businessLineId/proposal-template')
  publishProposalTemplate(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string, @Body(new ZodValidationPipe(updateBusinessLineProposalTemplateSchema)) input: UpdateBusinessLineProposalTemplateDto) { return this.businessLines.publishProposalTemplate(request, businessLineId, input); }

  @Get(':businessLineId/proposal-profile/logo')
  async proposalLogo(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string, @Res({ passthrough: true }) response: Response) {
    const logo = await this.businessLines.proposalLogo(request, businessLineId);
    response.setHeader('Content-Type', logo.mimeType);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(logo.stream);
  }

  @Post(':businessLineId/proposal-profile/logo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  uploadProposalLogo(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string, @UploadedFile() file: IncomingMediaFile | undefined) { return this.businessLines.uploadProposalLogo(request, businessLineId, file); }

  @Delete(':businessLineId/proposal-profile/logo')
  removeProposalLogo(@ApiRequest() request: ApiRequestDto, @Param('businessLineId', new ZodValidationPipe(businessLineIdSchema)) businessLineId: string) { return this.businessLines.removeProposalLogo(request, businessLineId); }
}
