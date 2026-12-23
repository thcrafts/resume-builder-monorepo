import { AuthAttemptsLimit, RequestThrottlerGuard } from '../common/throttle';
import {
  Controller,
  Post,
  UseGuards,
  Request,
  Body,
  UsePipes,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { LocalAuthGuard } from './local-auth.guard';
import { ZodValidationPipe } from 'src/validation.pipe';
import { registerSchema, type RegisterDto } from './dto/register.dto';

@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Post('register')
  @UseGuards(RequestThrottlerGuard)
  @AuthAttemptsLimit()
  @UsePipes(new ZodValidationPipe(registerSchema))
  async register(@Body() registerDto: RegisterDto) {
    return this.authService.register(registerDto);
  }

  // Throttled before the password check, so failed attempts count.
  @UseGuards(RequestThrottlerGuard, LocalAuthGuard)
  @AuthAttemptsLimit()
  @Post('login')
  login(@Request() req: { user: Parameters<AuthService['login']>[0] }) {
    return this.authService.login(req.user);
  }
}
