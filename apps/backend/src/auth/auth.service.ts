import { Injectable, ConflictException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { UsersService } from '../users/users.service';
import { RegisterDto } from './dto/register.dto';

type AuthUser = {
  _id: unknown;
  email: string;
  [key: string]: unknown;
};

/** What a successful password check returns (becomes `req.user`). */
export interface ValidatedUser {
  _id: unknown;
  name: string;
  email: string;
  role: string;
  template: string;
}

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  async validateUser(
    email: string,
    pass: string,
  ): Promise<ValidatedUser | null> {
    const user = await this.usersService.find({ email });

    if (user && (await bcrypt.compare(pass, user.password))) {
      return {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        template: user.template,
      };
    }
    return null;
  }

  login(user: AuthUser) {
    const payload = { _id: user._id, email: user.email };
    return {
      user,
      access_token: this.jwtService.sign(payload, { expiresIn: '30d' }),
    };
  }

  async register(registerDto: RegisterDto) {
    const existingUser = await this.usersService.find({
      email: registerDto.email,
    });
    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const user = await this.usersService.create({
      email: registerDto.email,
      name: registerDto.name,
      password: registerDto.password,
      role: 'user',
    });

    if (!user) {
      throw new ConflictException('Failed to create user');
    }

    return this.login(user);
  }
}
