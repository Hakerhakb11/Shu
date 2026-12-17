package com.shu.auth.application.dto;

public record UpdateProfileCommand(
        String displayName,
        String avatarUrl) {
}
