package com.shu.auth.presentation.mapper;

import com.shu.auth.application.dto.PublicUserProfile;
import com.shu.auth.application.dto.RegisteredUser;
import com.shu.auth.application.dto.UserProfile;
import com.shu.auth.presentation.dto.PublicUserProfileResponse;
import com.shu.auth.presentation.dto.RegisterResponse;
import com.shu.auth.presentation.dto.UserProfileResponse;

public final class AuthPresentationMapper {
    private AuthPresentationMapper() {}

    public static RegisterResponse toResponse(RegisteredUser user) {
        return new RegisterResponse(
                user.id(),
                user.email(),
                user.role().name(),
                user.displayName(),
                user.publicId());
    }

    public static UserProfileResponse toResponse(UserProfile profile) {
        return new UserProfileResponse(
                profile.id(),
                profile.publicId(),
                profile.email(),
                profile.displayName(),
                profile.avatarUrl(),
                profile.role().name());
    }

    public static PublicUserProfileResponse toResponse(PublicUserProfile profile) {
        return new PublicUserProfileResponse(
                profile.id(),
                profile.publicId(),
                profile.displayName(),
                profile.avatarUrl());
    }
}
