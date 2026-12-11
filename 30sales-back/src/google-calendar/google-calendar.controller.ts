import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { createGoogleMeetSchema, googleOAuthCallbackSchema, scheduleGoogleMeetSchema } from './google-calendar.dto';
import { GoogleCalendarService } from './google-calendar.service';

@Controller('api/v1/integrations/google/calendar')
export class GoogleCalendarController {
  constructor(private readonly googleCalendar: GoogleCalendarService) {}

  @Get('status')
  status(@ApiRequest() request: ApiRequestDto) { return this.googleCalendar.status(request); }

  @Post('authorization')
  authorization(@ApiRequest() request: ApiRequestDto) { return this.googleCalendar.authorization(request); }

  @Post('meetings')
  createMeeting(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(createGoogleMeetSchema)) input: z.infer<typeof createGoogleMeetSchema>) { return this.googleCalendar.createMeeting(request, input.opportunityId); }

  @Post('tasks/:taskId/meetings')
  createTaskMeeting(@ApiRequest() request: ApiRequestDto, @Param('taskId', new ZodValidationPipe(z.string().uuid())) taskId: string) { return this.googleCalendar.createTaskMeeting(request, taskId); }

  @Post('meetings/schedule')
  scheduleMeeting(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(scheduleGoogleMeetSchema)) input: z.infer<typeof scheduleGoogleMeetSchema>) { return this.googleCalendar.scheduleMeeting(request, input); }

  @Get('meetings')
  listMeetings(@ApiRequest() request: ApiRequestDto, @Query('opportunityId', new ZodValidationPipe(z.string().uuid())) opportunityId: string) { return this.googleCalendar.listMeetings(request, opportunityId); }

  @Get('callback')
  async callback(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(googleOAuthCallbackSchema)) query: z.infer<typeof googleOAuthCallbackSchema>, @Res() response: Response) {
    const redirectUrl = await this.googleCalendar.callback(request, query.state, query.code, query.error);
    return response.redirect(302, redirectUrl);
  }

  @Delete()
  @HttpCode(HttpStatus.OK)
  disconnect(@ApiRequest() request: ApiRequestDto) { return this.googleCalendar.disconnect(request); }
}
