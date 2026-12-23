import type { AuthedRequest } from 'src/auth/authed-request';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { AdminGuard } from 'src/auth/admin.guard';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  adminUpdateUserSchema,
  createUserSchema,
  revealApiKeysSchema,
  updateProfileSchema,
} from './dto/user.schemas';
import { ZodValidationPipe } from 'src/validation.pipe';
import { ParseObjectIdPipe } from 'src/common/object-id.pipe';
import { RequestThrottlerGuard, SecretRevealLimit } from 'src/common/throttle';

@Controller('users')
export class UsersController {
  constructor(private usersService: UsersService) {}

  @UseGuards(JwtAuthGuard)
  @Get('profile')
  async profile(@Request() req: AuthedRequest) {
    return this.usersService.findById(req.user._id);
  }

  @UseGuards(JwtAuthGuard)
  @Put('profile')
  async updateProfile(
    @Request() req: AuthedRequest,
    @Body(new ZodValidationPipe(updateProfileSchema)) updateUserDto: object,
  ) {
    return this.usersService.updateProfile(
      req.user._id,
      updateUserDto as UpdateUserDto,
    );
  }

  @UseGuards(JwtAuthGuard, RequestThrottlerGuard)
  @SecretRevealLimit()
  @Post('profile/reveal-api-keys')
  async revealApiKeys(
    @Request() req: AuthedRequest,
    @Body(new ZodValidationPipe(revealApiKeysSchema))
    body: { currentPassword: string },
  ) {
    return this.usersService.revealApiKeys(req.user._id, body.currentPassword);
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile/openrouter-usage')
  async getOpenrouterUsage(@Request() req: AuthedRequest) {
    return this.usersService.getOpenrouterUsage(req.user._id);
  }

  @UseGuards(JwtAuthGuard, AdminGuard)
  @Get()
  async findAll() {
    return this.usersService.findAll();
  }

  @UseGuards(JwtAuthGuard, AdminGuard)
  @Post()
  async create(
    @Body(new ZodValidationPipe(createUserSchema)) createUserDto: object,
  ) {
    return this.usersService.create(createUserDto as CreateUserDto);
  }

  @UseGuards(JwtAuthGuard, AdminGuard)
  @Put(':id')
  async update(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body(new ZodValidationPipe(adminUpdateUserSchema)) updateUserDto: object,
  ) {
    return this.usersService.update(id, updateUserDto as UpdateUserDto);
  }

  @UseGuards(JwtAuthGuard, AdminGuard)
  @Delete(':id')
  async delete(@Param('id', ParseObjectIdPipe) id: string) {
    return this.usersService.delete(id);
  }
}
