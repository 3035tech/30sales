import { Module } from '@nestjs/common';
import { SessionController } from './session.controller';
import { SessionService } from './session.service';
import { SessionRepository } from './session.repository';
import { AuthRedisService } from '../auth/auth-redis.service';
@Module({ controllers: [SessionController], providers: [SessionService, SessionRepository, AuthRedisService] })
export class SessionModule {}
