package com.shu.auth.presentation.dto;

import java.util.UUID;

public record UserProfileResponse(
        UUID id,
        String publicId,
        String email,
        String displayName,
        String avatarUrl,
        String role) {
}
