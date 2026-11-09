import { Injectable } from '@nestjs/common';
import { Argon2PasswordHasher } from '@clinic/security';

@Injectable()
export class PasswordHasher extends Argon2PasswordHasher {}
