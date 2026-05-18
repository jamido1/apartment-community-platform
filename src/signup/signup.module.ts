import { Module } from '@nestjs/common';
import { UsersModule } from '@/users/users.module';
import { SignupController } from './signup.controller';
import { SignupRepository } from './signup.repository';
import { SignupService } from './signup.service';

@Module({
  imports: [UsersModule],
  controllers: [SignupController],
  providers: [SignupService, SignupRepository],
})
export class SignupModule {}
